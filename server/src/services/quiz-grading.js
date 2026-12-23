import { randomUUID } from 'node:crypto';
import { HttpError } from '../lib/http-error.js';
import { prisma } from '../lib/prisma.js';

export function learnerQuestionOut({correct_answer_index: _, correct_answer_indices: __, explanation: ___, ...question}) {
  return question;
}

export function gradeQuiz(questions, answers, passingScore) {
  if (!questions.length) throw new HttpError(409, 'This quiz has no questions');
  if (answers.length !== questions.length) {
    throw new HttpError(422, 'Send one answer per question, including skipped questions');
  }

  const items = [];
  const results = questions.map((question, index) => {
    const answer = answers[index];
    const selected = answer === null ? [] : Array.isArray(answer) ? answer : [answer];
    if ((!question.is_multi_select && selected.length > 1) ||
        new Set(selected).size !== selected.length ||
        selected.some((option) => !Number.isInteger(option) || option < 0 || option >= question.options.length)) {
      throw new HttpError(422, `Invalid answer for question ${index + 1}`);
    }
    const expected = question.is_multi_select
      ? question.correct_answer_indices ?? []
      : [question.correct_answer_index];
    const correct = expected.length > 0 && expected.length === selected.length &&
      expected.every((option) => selected.includes(option));
    const maxPoints = question.max_points ?? 1;
    const matches = selected.filter((option) => expected.includes(option)).length;
    const partial = question.is_multi_select && question.partial_credit && expected.length > 0;
    const earnedPoints = correct ? maxPoints
      : partial ? maxPoints * Math.max(0, (2 * matches - selected.length) / expected.length) : 0;
    items.push({
      question_id: question.id, position: index, question_text: question.question_text,
      max_points: maxPoints, earned_points: earnedPoints, fully_correct: correct, skipped: !selected.length,
    });
    return {
      question_text: question.question_text,
      your_answer: selected.map((option) => question.options[option]).join(', ') || null,
      correct_answer: expected.map((option) => question.options[option]).join(', '),
      correct,
      earned_points: earnedPoints,
      max_points: maxPoints,
      explanation: question.explanation ?? '',
    };
  });
  const earned = items.reduce((sum, item) => sum + item.earned_points, 0);
  const possible = items.reduce((sum, item) => sum + item.max_points, 0);
  const score = Math.round(earned / possible * 100);
  return { score, passed: score >= (passingScore ?? 70), results, items };
}

export async function lockQuizEnrollment(tx, assessmentId, userId) {
  const [assessment] = await tx.$queryRawUnsafe(
    `SELECT a.passing_score,a.max_attempts,a.time_limit_minutes,a.time_per_question_seconds,a.question_pool_size,
       qa.time_percent,e.id enrollment_id
       FROM assessments a JOIN lessons l ON l.id=a.lesson_id
       JOIN course_sections cs ON cs.id=l.section_id JOIN courses c ON c.id=cs.course_id
       JOIN enrollments e ON e.course_id=c.id
       LEFT JOIN quiz_accommodations qa ON qa.assessment_id=a.id AND qa.enrollment_id=e.id
       WHERE a.id=$1::uuid AND e.user_id=$2::uuid AND e.status='active'
       AND gtech_has_learning_access(e.user_id,e.course_id,e.subscription_only)
       AND a.assessment_type='quiz' AND c.is_published
       AND NOW() >= e.enrolled_at + COALESCE(l.available_after_days,0) * INTERVAL '1 day'
       FOR UPDATE OF e`, assessmentId, userId,
  );
  if (!assessment) throw new HttpError(404, 'Quiz not available');
  return assessment;
}

export function quizQuestions(tx, assessmentId) {
  return tx.$queryRawUnsafe(
    'SELECT * FROM quiz_questions WHERE assessment_id=$1::uuid ORDER BY order_index,id', assessmentId,
  );
}

export async function quizAttemptStats(tx, assessmentId, assessment) {
  const [{ next_attempt, attempts_used }] = await tx.$queryRawUnsafe(
      'SELECT COALESCE(MAX(attempt_number),0)+1 next_attempt,COUNT(*)::int attempts_used FROM quiz_attempts WHERE enrollment_id=$1::uuid AND assessment_id=$2::uuid',
      String(assessment.enrollment_id), assessmentId,
  );
  return { next_attempt, remaining: assessment.max_attempts == null ? null : Math.max(0, assessment.max_attempts - attempts_used) };
}

export function assertQuizAttemptsAvailable(stats) {
  if (stats.remaining === 0) throw new HttpError(409, 'You have used all attempts for this quiz');
}

export async function saveQuizResult(tx, { assessmentId, enrollmentId, userId, answers, grade, stats }) {
  const [attempt] = await tx.$queryRawUnsafe(
    `INSERT INTO quiz_attempts(id,enrollment_id,assessment_id,user_id,answers,score_percent,passed,attempt_number,submitted_at)
     VALUES($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::jsonb,$6,$7,$8,NOW()) RETURNING *`,
    randomUUID(), enrollmentId, assessmentId, userId, JSON.stringify(answers), grade.score, grade.passed, stats.next_attempt,
  );
  const items = grade.items.filter((item) => item.question_id);
  if (items.length) await tx.$executeRawUnsafe(
    `INSERT INTO quiz_attempt_items(attempt_id,question_id,position,question_text,max_points,earned_points,fully_correct,skipped)
     SELECT $1::uuid,question_id,position,question_text,max_points,earned_points,fully_correct,skipped
     FROM jsonb_to_recordset($2::jsonb) AS items(
       question_id uuid,position integer,question_text text,max_points integer,earned_points numeric,
       fully_correct boolean,skipped boolean)`, String(attempt.id), JSON.stringify(items),
  );
  return {
    ...attempt,
    attempts_remaining: stats.remaining === null ? null : Math.max(0, stats.remaining - 1),
    results: grade.results,
  };
}

export async function submitQuiz(assessmentId, userId, answers) {
  return prisma.$transaction(async (tx) => {
    const assessment = await lockQuizEnrollment(tx, assessmentId, userId);
    const enrollmentId = String(assessment.enrollment_id);
    if (assessment.time_limit_minutes || assessment.time_per_question_seconds || assessment.question_pool_size) {
      throw new HttpError(409, 'Start a quiz session to submit this assessment');
    }
    const questions = await quizQuestions(tx, assessmentId);
    const grade = gradeQuiz(questions, answers, assessment.passing_score);
    const stats = await quizAttemptStats(tx, assessmentId, assessment);
    assertQuizAttemptsAvailable(stats);
    const active = await tx.$queryRawUnsafe(
      'SELECT 1 FROM timed_quiz_sessions WHERE enrollment_id=$1::uuid AND assessment_id=$2::uuid AND result IS NULL',
      enrollmentId, assessmentId,
    );
    if (active.length) throw new HttpError(409, 'Resume your timed quiz session to submit this assessment');
    return saveQuizResult(tx, { assessmentId, enrollmentId, userId, answers, grade, stats });
  });
}
