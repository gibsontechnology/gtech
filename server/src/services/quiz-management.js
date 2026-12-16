import { HttpError } from '../lib/http-error.js';
import { prisma } from '../lib/prisma.js';

export async function configureQuizPool(id, size) {
  const [quiz] = await prisma.$queryRawUnsafe(
    `UPDATE assessments a SET question_pool_size=$2,updated_at=NOW()
     WHERE a.id=$1::uuid AND a.assessment_type='quiz'
       AND ($2::int IS NULL OR $2 <= (SELECT COUNT(*) FROM quiz_questions WHERE assessment_id=a.id))
     RETURNING question_pool_size`, id, size,
  );
  if (!quiz) throw new HttpError(409, 'The pool size must fit the quiz question bank.');
  return quiz;
}

export async function setQuizAccommodation(assessmentId, courseId, enrollmentId, timePercent) {
  const affected = await prisma.$executeRawUnsafe(
    `INSERT INTO quiz_accommodations(assessment_id,enrollment_id,time_percent)
     SELECT a.id,e.id,$4 FROM assessments a
     JOIN enrollments e ON e.course_id=$2::uuid AND e.id=$3::uuid AND e.status='active'
     WHERE a.id=$1::uuid AND a.assessment_type='quiz'
     ON CONFLICT(assessment_id,enrollment_id) DO UPDATE SET time_percent=EXCLUDED.time_percent`,
    assessmentId, courseId, enrollmentId, timePercent,
  );
  if (!affected) throw new HttpError(404, 'Quiz or active course enrollment not found.');
}

export function quizItemAnalysis(assessmentId) {
  return prisma.$queryRawUnsafe(
    `SELECT i.question_id,i.question_text,i.max_points,COUNT(*)::int shown,
       COUNT(*) FILTER(WHERE i.fully_correct)::int fully_correct,
       COUNT(*) FILTER(WHERE i.skipped)::int skipped,
       ROUND(AVG(i.earned_points / i.max_points) * 100,1)::float average_percent
     FROM quiz_attempt_items i JOIN quiz_attempts a ON a.id=i.attempt_id
     WHERE a.assessment_id=$1::uuid
     GROUP BY i.question_id,i.question_text,i.max_points ORDER BY shown DESC,i.question_id,i.question_text,i.max_points`,
    assessmentId,
  );
}
