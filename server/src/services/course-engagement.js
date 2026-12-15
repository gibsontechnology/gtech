import { prisma } from '../lib/prisma.js';

const outcomeColumns = `
  COUNT(a.id)::int total,
  COUNT(*) FILTER(WHERE a.status='active')::int active,
  COUNT(*) FILTER(WHERE a.status='completed')::int completed,
  COUNT(*) FILTER(WHERE a.status='dropped')::int dropped,
  COUNT(*) FILTER(WHERE a.status='active' AND a.last_activity<=NOW()-INTERVAL '14 days')::int inactive,
  AVG(a.progress_percent) FILTER(WHERE a.status IN ('active','completed'))::float8 average_progress,
  (100.0 * COUNT(*) FILTER(WHERE a.status='dropped') / NULLIF(COUNT(a.id),0))::float8 dropout_rate
`;

export async function getCourseEngagement(courseId) {
  return prisma.$transaction((tx) => readCourseEngagement(tx, courseId), { isolationLevel: 'RepeatableRead' });
}

async function readCourseEngagement(tx, courseId) {
    const outcomes = await tx.$queryRawUnsafe(
      `WITH activity AS (
         SELECT e.id,e.status,e.progress_percent,
           date_trunc('month',e.enrolled_at AT TIME ZONE 'UTC') enrollment_month,
           GREATEST(e.enrolled_at,
             (SELECT MAX(updated_at) FROM lesson_progress WHERE enrollment_id=e.id),
             (SELECT MAX(submitted_at) FROM quiz_attempts WHERE enrollment_id=e.id),
             (SELECT MAX(submitted_at) FROM assignment_submissions WHERE enrollment_id=e.id)
           ) last_activity
         FROM enrollments e WHERE e.course_id=$1::uuid
       ), months AS (
         SELECT generate_series(
           date_trunc('month',NOW() AT TIME ZONE 'UTC')-INTERVAL '11 months',
           date_trunc('month',NOW() AT TIME ZONE 'UTC'),INTERVAL '1 month'
         ) AS intake_month
       )
       SELECT 'course' kind,NULL id,NULL label,${outcomeColumns} FROM activity a
       UNION ALL
       SELECT 'cohort',h.id::text,h.title,${outcomeColumns}
       FROM course_cohorts h LEFT JOIN course_cohort_members m ON m.cohort_id=h.id
       LEFT JOIN activity a ON a.id=m.enrollment_id
       WHERE h.course_id=$1::uuid GROUP BY h.id,h.title
       UNION ALL
       SELECT 'month',NULL,to_char(m.intake_month,'YYYY-MM'),${outcomeColumns}
       FROM months m LEFT JOIN activity a ON a.enrollment_month=m.intake_month GROUP BY m.intake_month
       ORDER BY kind,label,id`, courseId,
    );

    const competencies = await tx.$queryRawUnsafe(
      `WITH roster AS (
         SELECT id FROM enrollments WHERE course_id=$1::uuid AND status IN ('active','completed')
       ), definitions AS (
         SELECT item->>'id' id,item->>'title' title,item->'assessment_ids' assessment_ids,position
         FROM course_competency_settings s,
           LATERAL jsonb_array_elements(s.competencies) WITH ORDINALITY definition(item,position)
         WHERE s.course_id=$1::uuid
       ), course_assessments AS (
         SELECT a.id,a.assessment_type FROM assessments a JOIN lessons l ON l.id=a.lesson_id
         JOIN course_sections cs ON cs.id=l.section_id
         WHERE cs.course_id=$1::uuid AND a.assessment_type IN ('quiz','assignment','project')
       ), mappings AS (
         SELECT d.id competency_id,a.id assessment_id,a.assessment_type
         FROM definitions d CROSS JOIN LATERAL jsonb_array_elements_text(d.assessment_ids) evidence(id)
         LEFT JOIN course_assessments a ON a.id=evidence.id::uuid
       ), mapping_counts AS (
         SELECT competency_id,COUNT(*) expected,COUNT(assessment_id) valid FROM mappings GROUP BY competency_id
       ), relevant AS (
         SELECT DISTINCT assessment_id,assessment_type FROM mappings WHERE assessment_id IS NOT NULL
       ), passed AS (
         SELECT q.enrollment_id,q.assessment_id FROM quiz_attempts q
         JOIN roster r ON r.id=q.enrollment_id
         JOIN relevant a ON a.assessment_id=q.assessment_id AND a.assessment_type='quiz' WHERE q.passed
         UNION
         SELECT s.enrollment_id,s.assessment_id FROM assignment_submissions s
         JOIN roster r ON r.id=s.enrollment_id
         JOIN relevant a ON a.assessment_id=s.assessment_id AND a.assessment_type IN ('assignment','project')
         WHERE s.status='passed'
       ), demonstrated AS (
         SELECT m.competency_id,p.enrollment_id FROM mappings m
         JOIN passed p ON p.assessment_id=m.assessment_id
         JOIN mapping_counts c ON c.competency_id=m.competency_id AND c.valid=c.expected
         GROUP BY m.competency_id,p.enrollment_id,c.expected HAVING COUNT(*)=c.expected
       )
       SELECT d.id,d.title,(SELECT COUNT(*)::int FROM roster) eligible,
         (COALESCE(c.expected,0)=0 OR c.valid<>c.expected) needs_mapping,
         COUNT(demo.enrollment_id)::int demonstrated
       FROM definitions d LEFT JOIN mapping_counts c ON c.competency_id=d.id
       LEFT JOIN demonstrated demo ON demo.competency_id=d.id
       GROUP BY d.id,d.title,d.position,c.expected,c.valid ORDER BY d.position`, courseId,
    );

    const metrics = ({ kind: _kind, id: _id, label: _label, ...row }) => row;
    return {
      ...metrics(outcomes.find((row) => row.kind === 'course')),
      cohorts: outcomes.filter((row) => row.kind === 'cohort').map((row) => ({ id: row.id, title: row.label, ...metrics(row) })),
      months: outcomes.filter((row) => row.kind === 'month').map((row) => ({ month: row.label, ...metrics(row) })),
      competencies,
    };
}

export async function listEngagementSnapshots(courseId) {
  const rows = await prisma.$queryRawUnsafe(
    `SELECT to_char(snapshot_month,'YYYY-MM') AS "month",captured_at,report
     FROM course_engagement_snapshots WHERE course_id=$1::uuid ORDER BY snapshot_month DESC LIMIT 12`, courseId,
  );
  return rows;
}

export async function captureMissingEngagementSnapshots() {
  const courses = await prisma.$queryRawUnsafe(
    `SELECT c.id FROM courses c
     WHERE EXISTS(SELECT 1 FROM enrollments e WHERE e.course_id=c.id)
       AND NOT EXISTS(SELECT 1 FROM course_engagement_snapshots s
         WHERE s.course_id=c.id AND s.snapshot_month=date_trunc('month',NOW() AT TIME ZONE 'UTC')::date)
     ORDER BY c.id LIMIT 50`,
  );
  for (const { id } of courses) {
    try {
      await prisma.$transaction(async (tx) => {
        const [lock] = await tx.$queryRawUnsafe(
          'SELECT pg_try_advisory_xact_lock(hashtextextended($1,0)) locked', `engagement-snapshot:${id}`,
        );
        if (!lock.locked) return;
        const [existing] = await tx.$queryRawUnsafe(
          `SELECT 1 FROM course_engagement_snapshots WHERE course_id=$1::uuid
           AND snapshot_month=date_trunc('month',NOW() AT TIME ZONE 'UTC')::date`, id,
        );
        if (existing) return;
        const { months: _intakes, ...report } = await readCourseEngagement(tx, id);
        await tx.$executeRawUnsafe(
          `INSERT INTO course_engagement_snapshots(course_id,snapshot_month,captured_at,report)
           VALUES($1::uuid,date_trunc('month',NOW() AT TIME ZONE 'UTC')::date,NOW(),$2::jsonb)
           ON CONFLICT(course_id,snapshot_month) DO NOTHING`, id, JSON.stringify(report),
        );
      }, { isolationLevel: 'RepeatableRead' });
    } catch (error) {
      console.error('Could not capture monthly course engagement snapshot', { courseId: id, message: error.message });
    }
  }
}
