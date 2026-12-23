import { HttpError } from '../lib/http-error.js';
import { prisma } from '../lib/prisma.js';

async function lockRegistration(tx, courseId, cohortId) {
  const [cohort] = await tx.$queryRawUnsafe(
    `SELECT h.id,h.seat_limit,h.self_registration,c.is_published,
       COALESCE(registration_open<=NOW(),true) started,COALESCE(registration_close>NOW(),true) open
     FROM course_cohorts h JOIN courses c ON c.id=h.course_id WHERE h.course_id=$1::uuid AND h.id=$2::uuid
     FOR UPDATE OF h`, courseId, cohortId,
  );
  if (!cohort) throw new HttpError(404, 'Cohort not found.');
  return cohort;
}

export async function configureCohortRegistration(courseId, cohortId, settings) {
  return prisma.$transaction(async (tx) => {
    await lockRegistration(tx, courseId, cohortId);
    await tx.$executeRawUnsafe(
      `UPDATE course_cohorts SET self_registration=$2,registration_open=$3::timestamptz,
       registration_close=$4::timestamptz,seat_limit=$5 WHERE id=$1::uuid`,
      cohortId, settings.self_registration, settings.registration_open, settings.registration_close, settings.seat_limit,
    );
    if (settings.self_registration) await fillCohortSeats(tx, courseId, cohortId);
  });
}

export function listCohortRegistration(courseId, userId) {
  return prisma.$queryRawUnsafe(
    `SELECT h.id,h.title,h.registration_open,h.registration_close,h.seat_limit,
       CASE WHEN m.enrollment_id IS NOT NULL THEN 'member' WHEN w.enrollment_id IS NOT NULL THEN 'waitlisted' END state
     FROM course_cohorts h JOIN courses c ON c.id=h.course_id AND c.is_published
     JOIN enrollments e ON e.course_id=c.id AND e.user_id=$2::uuid AND e.status='active'
       AND gtech_has_learning_access(e.user_id,e.course_id,e.subscription_only)
     LEFT JOIN course_cohort_members m ON m.cohort_id=h.id AND m.enrollment_id=e.id
     LEFT JOIN course_cohort_waitlist w ON w.cohort_id=h.id AND w.enrollment_id=e.id
     WHERE h.course_id=$1::uuid AND (h.self_registration OR m.enrollment_id IS NOT NULL OR w.enrollment_id IS NOT NULL)
     ORDER BY h.title,h.id`, courseId, userId,
  );
}

export async function fillCohortSeats(tx, courseId, cohortId) {
  const cohort = await lockRegistration(tx, courseId, cohortId);
  if (!cohort.self_registration || !cohort.open || !cohort.started || !cohort.is_published) return;
  await tx.$executeRawUnsafe(
    `DELETE FROM course_cohort_waitlist w WHERE w.cohort_id=$1::uuid AND NOT EXISTS(
       SELECT 1 FROM enrollments e WHERE e.id=w.enrollment_id AND e.course_id=$2::uuid AND e.status='active')
     OR w.cohort_id=$1::uuid AND EXISTS(SELECT 1 FROM course_cohort_members m
       WHERE m.cohort_id=w.cohort_id AND m.enrollment_id=w.enrollment_id)`, cohortId, courseId,
  );
  await tx.$executeRawUnsafe(
    `WITH next AS (
       SELECT w.enrollment_id FROM course_cohort_waitlist w JOIN enrollments e ON e.id=w.enrollment_id
       WHERE w.cohort_id=$1::uuid AND e.course_id=$2::uuid AND e.status='active'
       AND gtech_has_learning_access(e.user_id,e.course_id,e.subscription_only)
       ORDER BY w.queued_at,w.enrollment_id LIMIT (SELECT CASE WHEN $3::int IS NULL THEN NULL
         ELSE GREATEST(0,$3::int-COUNT(*)::int) END FROM course_cohort_members WHERE cohort_id=$1::uuid)
     ), enrolled AS (
       INSERT INTO course_cohort_members(cohort_id,enrollment_id)
       SELECT $1::uuid,enrollment_id FROM next ON CONFLICT DO NOTHING RETURNING enrollment_id
     ) DELETE FROM course_cohort_waitlist w USING enrolled
     WHERE w.cohort_id=$1::uuid AND w.enrollment_id=enrolled.enrollment_id`, cohortId, courseId, cohort.seat_limit,
  );
}

export async function setCohortRegistration(courseId, cohortId, userId, join) {
  return prisma.$transaction(async (tx) => {
    const cohort = await lockRegistration(tx, courseId, cohortId);
    const [enrollment] = await tx.$queryRawUnsafe(
      `SELECT e.id,EXISTS(SELECT 1 FROM course_cohort_members m WHERE m.enrollment_id=e.id AND m.cohort_id=$3::uuid) member
       FROM enrollments e WHERE e.course_id=$1::uuid AND e.user_id=$2::uuid AND e.status='active'
       AND gtech_has_learning_access(e.user_id,e.course_id,e.subscription_only)`,
      courseId, userId, cohortId,
    );
    if (!enrollment || !cohort.is_published) throw new HttpError(404, 'Active cohort enrollment unavailable.');
    if (!join) {
      await tx.$executeRawUnsafe('DELETE FROM course_cohort_waitlist WHERE cohort_id=$1::uuid AND enrollment_id=$2::uuid', cohortId, enrollment.id);
      return { state: enrollment.member ? 'member' : null };
    }
    if (enrollment.member) return { state: 'member' };
    if (!cohort.self_registration || !cohort.open || !cohort.started) throw new HttpError(409, 'Cohort registration is closed.');
    await tx.$executeRawUnsafe(
      `INSERT INTO course_cohort_waitlist(cohort_id,enrollment_id) VALUES($1::uuid,$2::uuid) ON CONFLICT DO NOTHING`,
      cohortId, enrollment.id,
    );
    await fillCohortSeats(tx, courseId, cohortId);
    const [state] = await tx.$queryRawUnsafe(
      'SELECT EXISTS(SELECT 1 FROM course_cohort_members WHERE cohort_id=$1::uuid AND enrollment_id=$2::uuid) admitted',
      cohortId, enrollment.id,
    );
    return { state: state.admitted ? 'member' : 'waitlisted' };
  });
}
