import { randomInt, randomUUID } from 'node:crypto';
import { HttpError } from '../lib/http-error.js';
import { prisma } from '../lib/prisma.js';
import {
  assertQuizAttemptsAvailable, gradeQuiz, learnerQuestionOut, lockQuizEnrollment,
  quizAttemptStats, quizQuestions, saveQuizResult,
} from './quiz-grading.js';

function deadline(now, seconds) {
  return seconds > 0 ? new Date(now.getTime() + seconds * 1000) : null;
}

export function selectQuizQuestions(questions, poolSize) {
  if (!poolSize) return questions;
  if (poolSize > questions.length) throw new HttpError(409, 'The question bank has fewer questions than this quiz requires');
  const shuffled = [...questions];
  for (let index = 0; index < poolSize; index++) {
    const selected = randomInt(index, shuffled.length);
    [shuffled[index], shuffled[selected]] = [shuffled[selected], shuffled[index]];
  }
  return shuffled.slice(0, poolSize);
}

function view(session, now) {
  if (session.result) return { id: session.id, result: session.result };
  return {
    id: session.id,
    question: learnerQuestionOut(session.questions[session.answers.length]),
    question_index: session.answers.length,
    question_count: session.questions.length,
    quiz_deadline: session.quiz_deadline,
    question_deadline: session.question_deadline,
    server_time: now,
  };
}

async function finish(tx, session, context, answers) {
  const fullAnswers = session.questions.map((_, index) => answers[index] ?? null);
  const grade = gradeQuiz(session.questions, fullAnswers, session.passing_score);
  // Save review for the learner only after passing or exhausting the available attempts.
  if (!grade.passed && (context.stats.remaining === null || context.stats.remaining > 1)) {
    grade.results = [];
  }
  const attempt = await saveQuizResult(tx, { ...context, answers: fullAnswers, grade });
  const result = { ...attempt, passing_score: session.passing_score };
  await tx.$executeRawUnsafe(
    'UPDATE timed_quiz_sessions SET result=$2::jsonb WHERE id=$1::uuid', session.id, JSON.stringify(result),
  );
  return { id: session.id, result };
}

async function advance(tx, session, context, { questionIndex, answer } = {}) {
  const { now } = context;
  if (session.result) return view(session, now);
  if (session.quiz_deadline && now >= session.quiz_deadline) {
    return finish(tx, session, context, session.answers);
  }
  const index = session.answers.length;
  if (questionIndex !== undefined && questionIndex !== index) return view(session, now);
  const expired = session.question_deadline && now >= session.question_deadline;
  if (!expired && questionIndex === undefined) return view(session, now);

  const acceptedAnswer = expired ? null : answer;
  // Use the same validation rules as untimed quizzes before storing an answer.
  gradeQuiz([session.questions[index]], [acceptedAnswer], session.passing_score);
  const answers = [...session.answers, acceptedAnswer];
  if (answers.length === session.questions.length) return finish(tx, session, context, answers);

  const questionDeadline = deadline(now, session.question_seconds);
  await tx.$executeRawUnsafe(
    'UPDATE timed_quiz_sessions SET answers=$2::jsonb,question_deadline=$3::timestamptz WHERE id=$1::uuid',
    session.id, JSON.stringify(answers), questionDeadline,
  );
  return view({ ...session, answers, question_deadline: questionDeadline }, now);
}

async function quizContext(tx, assessmentId, userId) {
  const assessment = await lockQuizEnrollment(tx, assessmentId, userId);
  const [clock] = await tx.$queryRawUnsafe('SELECT clock_timestamp() now');
  return {
    assessment, assessmentId, userId, now: clock.now,
    enrollmentId: String(assessment.enrollment_id),
    stats: await quizAttemptStats(tx, assessmentId, assessment),
  };
}

export async function startTimedQuiz(assessmentId, userId, previousSessionId) {
  return prisma.$transaction(async (tx) => {
    const context = await quizContext(tx, assessmentId, userId);
    // The enrollment lock serializes starts and submissions across tabs and devices.
    const [last] = await tx.$queryRawUnsafe(
      `SELECT * FROM timed_quiz_sessions WHERE enrollment_id=$1::uuid AND assessment_id=$2::uuid
       ORDER BY (result IS NULL) DESC, (result->>'attempt_number')::int DESC NULLS LAST LIMIT 1`,
      context.enrollmentId, assessmentId,
    );
    if (last && (!last.result || last.id !== previousSessionId)) return advance(tx, last, context);

    const { assessment, now } = context;
    if (!assessment.time_limit_minutes && !assessment.time_per_question_seconds && !assessment.question_pool_size) {
      throw new HttpError(409, 'This quiz does not use sessions');
    }
    assertQuizAttemptsAvailable(context.stats);
    const questions = selectQuizQuestions(await quizQuestions(tx, assessmentId), assessment.question_pool_size);
    if (!questions.length) throw new HttpError(409, 'This quiz has no questions');
    const timeMultiplier = (assessment.time_percent ?? 100) / 100;
    const quizSeconds = Math.ceil((assessment.time_limit_minutes ?? 0) * 60 * timeMultiplier);
    const questionSeconds = assessment.time_per_question_seconds
      ? Math.ceil(assessment.time_per_question_seconds * timeMultiplier) : null;
    const [session] = await tx.$queryRawUnsafe(
      `INSERT INTO timed_quiz_sessions
       (id,assessment_id,enrollment_id,questions,passing_score,question_seconds,quiz_deadline,question_deadline)
       VALUES($1::uuid,$2::uuid,$3::uuid,$4::jsonb,$5,$6,$7::timestamptz,$8::timestamptz) RETURNING *`,
      randomUUID(), assessmentId, context.enrollmentId, JSON.stringify(questions), assessment.passing_score ?? 70,
      questionSeconds, deadline(now, quizSeconds), deadline(now, questionSeconds),
    );
    return view(session, now);
  });
}

export async function answerTimedQuiz(assessmentId, userId, sessionId, submission) {
  return prisma.$transaction(async (tx) => {
    const context = await quizContext(tx, assessmentId, userId);
    const [session] = await tx.$queryRawUnsafe(
      'SELECT * FROM timed_quiz_sessions WHERE id=$1::uuid AND assessment_id=$2::uuid AND enrollment_id=$3::uuid',
      sessionId, assessmentId, context.enrollmentId,
    );
    if (!session) throw new HttpError(404, 'Quiz session not found');
    return advance(tx, session, context, submission);
  });
}
