import { randomUUID } from 'node:crypto';
import { HttpError } from '../lib/http-error.js';
import { prisma } from '../lib/prisma.js';
import { managedCourseIds } from './course-access.js';

export function learningPathProgress(steps, available = true) {
  let previousCompleted = true;
  let completed = 0;
  const results = steps.map((step) => {
    let status = 'ready';
    if (step.enrollment_status === 'completed') status = 'completed';
    else if (!available || !step.is_published) status = 'unavailable';
    else if (step.requires_previous && !previousCompleted) status = 'locked';
    else if (step.enrollment_status === 'active') status = 'in_progress';
    previousCompleted = status === 'completed';
    if (previousCompleted) completed++;
    return {
      course_id: step.is_published ? step.course_id : null,
      title: step.is_published || previousCompleted ? step.course_title : 'Unavailable course',
      requires_previous: step.requires_previous, status,
    };
  });
  return {
    steps: results, completed,
    next_step: results.findIndex((step) => ['ready', 'in_progress'].includes(step.status)),
  };
}

export function listPublicPaths() {
  return prisma.$queryRawUnsafe(
    `SELECT p.id,p.title,p.description,COUNT(s.position)::int step_count
     FROM learning_paths p JOIN learning_path_steps s ON s.path_id=p.id
     WHERE p.published GROUP BY p.id ORDER BY p.title,p.id LIMIT 100`,
  );
}

export function listManagedPaths(user) {
  return prisma.$queryRawUnsafe(
    `SELECT p.id,p.title,p.description,p.published,p.revision,
       COALESCE(jsonb_agg(jsonb_build_object('course_id',s.course_id,'requires_previous',s.requires_previous)
       ORDER BY s.position) FILTER (WHERE s.position IS NOT NULL),'[]') steps
     FROM learning_paths p LEFT JOIN learning_path_steps s ON s.path_id=p.id
     WHERE $1::bool OR p.owner_id=$2::uuid GROUP BY p.id ORDER BY p.updated_at DESC`,
    ['admin','superadmin'].includes(user.role), String(user.id),
  );
}

export async function saveLearningPath(user, pathId, body) {
  const steps = body.steps.map((step, position) => ({
    ...step, requires_previous: position > 0 && step.requires_previous,
  }));
  const ids = steps.map((step) => step.course_id);
  const managed = await managedCourseIds(user);
  if (managed !== null && ids.some((id) => !managed.includes(id))) {
    throw new HttpError(403, 'You can only add courses you manage.');
  }
  const administrator = ['admin','superadmin'].includes(user.role);
  return prisma.$transaction(async (tx) => {
    if (pathId) {
      const [current] = await tx.$queryRawUnsafe(
        'SELECT owner_id,revision FROM learning_paths WHERE id=$1::uuid FOR UPDATE', pathId,
      );
      if (!current || (!administrator && current.owner_id !== String(user.id))) throw new HttpError(404, 'Learning path not found.');
      if (current.revision !== body.revision) throw new HttpError(409, 'The path changed. Reload before editing.');
    }
    const courses = await tx.$queryRawUnsafe(
      'SELECT id,title,is_published FROM courses WHERE id IN (SELECT value::uuid FROM jsonb_array_elements_text($1::jsonb)) ORDER BY id FOR SHARE',
      JSON.stringify(ids),
    );
    const byId = new Map(courses.map((course) => [course.id, course]));
    if (courses.length !== ids.length) throw new HttpError(422, 'One or more selected courses no longer exist.');
    if (body.published) {
      if (courses.some((course) => !course.is_published)) throw new HttpError(422, 'Publish all courses before publishing the path.');
      const prerequisites = await tx.$queryRawUnsafe(
        `SELECT course_id,prerequisite_course_id FROM course_prerequisites
         WHERE course_id IN (SELECT value::uuid FROM jsonb_array_elements_text($1::jsonb))`, JSON.stringify(ids),
      );
      const positions = new Map(ids.map((id, index) => [id, index]));
      if (prerequisites.some((row) => positions.has(row.prerequisite_course_id) &&
          positions.get(row.prerequisite_course_id) >= positions.get(row.course_id))) {
        throw new HttpError(422, 'Place each in-path course prerequisite before the course that requires it.');
      }
    }
    const id = pathId ?? randomUUID();
    const [saved] = pathId
      ? await tx.$queryRawUnsafe(
        'UPDATE learning_paths SET title=$2,description=$3,published=$4,revision=revision+1,updated_at=NOW() WHERE id=$1::uuid RETURNING id,title,description,published,revision',
        id, body.title, body.description, body.published,
      )
      : await tx.$queryRawUnsafe(
        'INSERT INTO learning_paths(id,title,description,published,owner_id) VALUES($1::uuid,$2,$3,$4,$5::uuid) RETURNING id,title,description,published,revision',
        id, body.title, body.description, body.published, String(user.id),
      );
    if (pathId) await tx.$executeRawUnsafe('DELETE FROM learning_path_steps WHERE path_id=$1::uuid', id);
    for (const [position, step] of steps.entries()) {
      await tx.$executeRawUnsafe(
        'INSERT INTO learning_path_steps(path_id,position,course_id,course_title,requires_previous) VALUES($1::uuid,$2,$3::uuid,$4,$5)',
        id, position, step.course_id, byId.get(step.course_id).title, step.requires_previous,
      );
    }
    return { ...saved, steps };
  });
}

export async function readLearnerPaths(userId, pathId = null) {
  const rows = await prisma.$queryRawUnsafe(
    `SELECT p.id,p.title,p.description,p.published,p.revision,m.joined_at,
       COALESCE(jsonb_agg(jsonb_build_object(
         'course_id',c.id,'course_title',COALESCE(c.title,s.course_title),
         'is_published',COALESCE(c.is_published,FALSE) AND p.published,
         'enrollment_status',e.status,'requires_previous',s.requires_previous
       ) ORDER BY s.position) FILTER (WHERE s.position IS NOT NULL),'[]') steps
     FROM learning_paths p LEFT JOIN learning_path_members m ON m.path_id=p.id AND m.user_id=$1::uuid
     LEFT JOIN learning_path_steps s ON s.path_id=p.id LEFT JOIN courses c ON c.id=s.course_id
     LEFT JOIN enrollments e ON e.course_id=c.id AND e.user_id=$1::uuid
     WHERE ($2::uuid IS NULL AND m.user_id IS NOT NULL)
        OR (p.id=$2::uuid AND (p.published OR m.user_id IS NOT NULL))
     GROUP BY p.id,m.joined_at ORDER BY p.title,p.id`, userId, pathId,
  );
  return rows.map(({ steps, published, ...path }) => ({
    ...path, published, ...learningPathProgress(steps, published),
  }));
}

export async function joinLearningPath(pathId, userId) {
  const rows = await prisma.$queryRawUnsafe(
    `INSERT INTO learning_path_members(path_id,user_id)
     SELECT id,$2::uuid FROM learning_paths WHERE id=$1::uuid AND published
     ON CONFLICT(path_id,user_id) DO NOTHING RETURNING path_id`, pathId, userId,
  );
  const [path] = await readLearnerPaths(userId, pathId);
  if (!path || (!rows.length && !path.joined_at)) throw new HttpError(404, 'Learning path not available.');
  return path;
}

export async function openLearningPathStep(pathId, userId, index, revision) {
  const [path] = await readLearnerPaths(userId, pathId);
  if (!path?.joined_at || !path.published) throw new HttpError(404, 'Join a published learning path first.');
  if (path.revision !== revision) throw new HttpError(409, 'The path changed. Refresh to see its latest steps.');
  const step = path.steps[index];
  if (!step) throw new HttpError(404, 'Path step not found.');
  if (step.status === 'locked' || !step.course_id) throw new HttpError(409, 'This path step is not available yet.');
  return { course_id: step.course_id, enrolled: ['completed', 'in_progress'].includes(step.status) };
}
