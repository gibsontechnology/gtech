import { randomUUID } from 'node:crypto';
import { HttpError } from '../lib/http-error.js';
import { prisma } from '../lib/prisma.js';
import { fillCohortSeats } from './cohort-registration.js';

const postsColumn = `COALESCE((
  SELECT jsonb_agg(post ORDER BY starts_at NULLS LAST,created_at DESC,id)
  FROM (SELECT id,kind,title,body,starts_at,ends_at,meeting_url,created_at
        FROM course_cohort_posts WHERE cohort_id=h.id ORDER BY created_at DESC,id LIMIT 100) post
),'[]'::jsonb) posts`;

export function listCohorts(courseId) {
  return prisma.$queryRawUnsafe(
    `SELECT h.id,h.title,h.self_registration,h.registration_open,h.registration_close,h.seat_limit,${postsColumn},COALESCE((
       SELECT jsonb_agg(cm.enrollment_id) FROM course_cohort_members cm WHERE cm.cohort_id=h.id
     ),'[]'::jsonb) members
     FROM course_cohorts h WHERE h.course_id=$1::uuid ORDER BY h.title,h.id`, courseId,
  );
}

export function learnerCohorts(userId) {
  return prisma.$queryRawUnsafe(
    `SELECT h.id,h.title,c.title course_title,${postsColumn}
     FROM course_cohort_members cm JOIN enrollments e ON e.id=cm.enrollment_id
     JOIN course_cohorts h ON h.id=cm.cohort_id AND h.course_id=e.course_id
     JOIN courses c ON c.id=h.course_id AND c.is_published
     WHERE e.user_id=$1::uuid AND e.status IN ('active','completed')
       AND gtech_has_learning_access(e.user_id,e.course_id,e.subscription_only) ORDER BY c.title,h.title,h.id`, userId,
  );
}

export async function createCohort(courseId, title) {
  const [cohort] = await prisma.$queryRawUnsafe(
    'INSERT INTO course_cohorts(id,course_id,title) VALUES($1::uuid,$2::uuid,$3) RETURNING id,title',
    randomUUID(), courseId, title,
  );
  return { ...cohort, members: [], posts: [] };
}

export async function setCohortMember(courseId, cohortId, enrollmentId, include) {
  await prisma.$transaction(async (tx) => {
    await tx.$queryRawUnsafe('SELECT id FROM course_cohorts WHERE id=$1::uuid AND course_id=$2::uuid FOR UPDATE', cohortId, courseId);
  const rows = await tx.$queryRawUnsafe(
    `WITH eligible AS (
       SELECT h.id cohort_id,e.id enrollment_id FROM course_cohorts h JOIN enrollments e ON e.course_id=h.course_id
       WHERE h.course_id=$1::uuid AND h.id=$2::uuid AND e.id=$3::uuid
         AND (NOT $4::boolean OR e.status IN ('active','completed'))
     ), inserted AS (
       INSERT INTO course_cohort_members(cohort_id,enrollment_id)
       SELECT cohort_id,enrollment_id FROM eligible WHERE $4::boolean ON CONFLICT DO NOTHING
     ), removed AS (
       DELETE FROM course_cohort_members cm USING eligible
       WHERE cm.cohort_id=eligible.cohort_id AND cm.enrollment_id=eligible.enrollment_id AND NOT $4::boolean
     )
     SELECT 1 FROM eligible`, courseId, cohortId, enrollmentId, include,
  );
  if (!rows.length) throw new HttpError(404, 'Cohort or enrollment not found in this course.');
    await fillCohortSeats(tx, courseId, cohortId);
  });
}

export async function addCohortPost(courseId, cohortId, post) {
  const [saved] = await prisma.$queryRawUnsafe(
    `INSERT INTO course_cohort_posts(id,cohort_id,kind,title,body,starts_at,ends_at,meeting_url)
     SELECT $1::uuid,id,$2,$3,$4,$5::timestamptz,$6::timestamptz,$7 FROM course_cohorts
     WHERE course_id=$8::uuid AND id=$9::uuid
     RETURNING id,kind,title,body,starts_at,ends_at,meeting_url,created_at`,
    randomUUID(), post.kind, post.title, post.body, post.starts_at ?? null, post.ends_at ?? null,
    post.meeting_url ?? null, courseId, cohortId,
  );
  if (!saved) throw new HttpError(404, 'Cohort not found.');
  return saved;
}

export async function deleteCohortPost(courseId, cohortId, postId) {
  const count = await prisma.$executeRawUnsafe(
    `DELETE FROM course_cohort_posts p USING course_cohorts h
     WHERE p.id=$1::uuid AND p.cohort_id=h.id AND h.id=$2::uuid AND h.course_id=$3::uuid`,
    postId, cohortId, courseId,
  );
  if (!count) throw new HttpError(404, 'Cohort post not found.');
}
