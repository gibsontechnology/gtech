import { randomUUID } from 'node:crypto';
import { config } from '../config.js';
import { enqueueDurable } from '../jobs/durable.js';
import { HttpError } from '../lib/http-error.js';
import { prisma } from '../lib/prisma.js';

export function recordLessonProgress({ courseId, lessonId, user, progress }) {
  const userId = String(user.id);
  return prisma.$transaction(async (tx) => {
    const [enrollment] = await tx.$queryRawUnsafe(
      `SELECT id,status FROM enrollments WHERE course_id=$1::uuid AND user_id=$2::uuid
       AND status IN ('active','completed') AND gtech_has_learning_access(user_id,course_id,subscription_only)
       FOR UPDATE`, courseId, userId,
    );
    if (!enrollment) throw new HttpError(403, 'Not enrolled');
    const enrollmentId = String(enrollment.id);
    const [lesson] = await tx.$queryRawUnsafe(
      `SELECT COALESCE(version.snapshot->>'lesson_type',l.lesson_type::text) lesson_type,
       CASE WHEN version.id IS NULL THEN l.duration_seconds ELSE (version.snapshot->>'duration_seconds')::int END duration_seconds,
       (SELECT CASE cu.move_on
         WHEN 'Completed' THEN outcomes.completed WHEN 'Passed' THEN outcomes.passed
         WHEN 'CompletedAndPassed' THEN outcomes.completed AND outcomes.passed
         WHEN 'CompletedOrPassed' THEN outcomes.completed OR outcomes.passed ELSE true END
        FROM lesson_cmi5_units cu CROSS JOIN LATERAL (
          SELECT count(*) FILTER(WHERE st.verb='completed')>0 completed,
                 count(*) FILTER(WHERE st.verb='passed')>0 passed
          FROM cmi5_statements st JOIN cmi5_launch_sessions session ON session.id=st.session_id
          WHERE session.lesson_id=l.id AND session.enrollment_id=$3::uuid
           AND session.unit->>'publisher_id'=cu.publisher_id
        ) outcomes WHERE cu.lesson_id=l.id) cmi5_satisfied
       FROM lessons l JOIN course_sections cs ON cs.id=l.section_id
       LEFT JOIN lesson_content_versions version ON version.lesson_id=l.id AND version.status='published'
       WHERE l.id=$1::uuid AND cs.course_id=$2::uuid`, lessonId, courseId,enrollmentId,
    );
    if (!lesson) throw new HttpError(404, 'Lesson not found');

    const [previous] = await tx.$queryRawUnsafe(
      'SELECT id,is_completed,watch_position_seconds FROM lesson_progress WHERE enrollment_id=$1::uuid AND lesson_id=$2::uuid',
      enrollmentId, lessonId,
    );
    const position = Math.max(progress.watch_position_seconds, Number(previous?.watch_position_seconds ?? 0));
    const contentComplete = lesson.lesson_type === 'video' && lesson.duration_seconds
      ? position / lesson.duration_seconds >= 0.7
      : progress.is_completed || Boolean(previous?.is_completed);
    const [{ requirements_met }] = await tx.$queryRawUnsafe(
      `SELECT NOT EXISTS (
         SELECT 1 FROM assessments a
         WHERE a.lesson_id=$1::uuid AND a.is_mandatory=TRUE AND (
           (a.assessment_type='quiz' AND NOT EXISTS (
             SELECT 1 FROM quiz_attempts qa WHERE qa.assessment_id=a.id AND qa.enrollment_id=$2::uuid AND qa.passed=TRUE
           ))
           OR (a.assessment_type IN ('assignment','project') AND NOT EXISTS (
             SELECT 1 FROM assignment_submissions sub
             WHERE sub.assessment_id=a.id AND sub.enrollment_id=$2::uuid AND sub.status='passed'
           ))
         )
       ) requirements_met`, lessonId, enrollmentId,
    );
    const complete = contentComplete && requirements_met && lesson.cmi5_satisfied!==false;
    const [saved] = previous ? await tx.$queryRawUnsafe(
      `UPDATE lesson_progress SET is_completed=is_completed OR $1,
       watch_position_seconds=GREATEST(watch_position_seconds,$2),
       completed_at=CASE WHEN is_completed OR $1 THEN COALESCE(completed_at,NOW()) END,updated_at=NOW()
       WHERE id=$3::uuid RETURNING is_completed,watch_position_seconds,completed_at`,
      complete, position, String(previous.id),
    ) : await tx.$queryRawUnsafe(
      `INSERT INTO lesson_progress(id,enrollment_id,lesson_id,is_completed,watch_position_seconds,completed_at,updated_at)
       VALUES($1::uuid,$2::uuid,$3::uuid,$4,$5,CASE WHEN $4 THEN NOW() ELSE NULL END,NOW())
       RETURNING is_completed,watch_position_seconds,completed_at`,
      randomUUID(), enrollmentId, lessonId, complete, position,
    );
    const [{ total, done }] = await tx.$queryRawUnsafe(
      `SELECT COUNT(DISTINCT l.id)::int total,COUNT(DISTINCT lp.lesson_id) FILTER(WHERE lp.is_completed)::int done
       FROM lessons l JOIN course_sections cs ON cs.id=l.section_id
       LEFT JOIN lesson_progress lp ON lp.lesson_id=l.id AND lp.enrollment_id=$2::uuid WHERE cs.course_id=$1::uuid`,
      courseId, enrollmentId,
    );
    const percent = total ? done / total * 100 : 0;
    await tx.$executeRawUnsafe('UPDATE enrollments SET progress_percent=$1 WHERE id=$2::uuid', percent, enrollmentId);
    const credential = percent >= 100 && enrollment.status === 'active'
      ? await completeEnrollment(tx, { enrollmentId, courseId, user, userId })
      : { certificate_number: null, badge_issued: false };
    return { lesson_id: lessonId, ...saved, progress_percent: percent, requirements_met, ...credential };
  });
}

async function completeEnrollment(tx, { enrollmentId, courseId, user, userId }) {
  const number = `GTECH-${new Date().getFullYear()}-${randomUUID().slice(0, 8).toUpperCase()}`;
  await tx.$executeRawUnsafe(
    "UPDATE enrollments SET status='completed',completed_at=NOW() WHERE id=$1::uuid", enrollmentId,
  );
  const [certificate] = await tx.$queryRawUnsafe(
    `INSERT INTO certificates(id,enrollment_id,user_id,course_id,certificate_number,issued_at)
     VALUES($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5,NOW())
     ON CONFLICT(enrollment_id) DO NOTHING RETURNING certificate_number`,
    randomUUID(), enrollmentId, userId, courseId, number,
  );
  if (!certificate) return { certificate_number: null, badge_issued: false };

  const [course] = await tx.$queryRawUnsafe('SELECT title FROM courses WHERE id=$1::uuid', courseId);
  const [badge] = await tx.$queryRawUnsafe(
    `INSERT INTO badges(id,enrollment_id,user_id,course_id,badge_type,title,issued_at)
     VALUES($1::uuid,$2::uuid,$3::uuid,$4::uuid,'course_completion',$5,NOW())
     ON CONFLICT(enrollment_id,badge_type) DO NOTHING RETURNING id`,
    randomUUID(), enrollmentId, userId, courseId, `${course.title} Completion`,
  );
  await enqueueDurable('send_course_completion', {
    email: user.email,
    name: user.full_name || user.email,
    course_title: course.title,
    certificate_number: number,
    certificate_url: `${config.FRONTEND_URL}/courses/certificate/${number}`,
  }, { db: tx });
  return { certificate_number: certificate.certificate_number, badge_issued: Boolean(badge) };
}
