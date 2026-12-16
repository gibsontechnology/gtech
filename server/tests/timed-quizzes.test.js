import { beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';

const db = vi.hoisted(() => ({ $transaction: vi.fn() }));
vi.mock('../src/lib/prisma.js', () => ({ prisma: db, disconnectPrisma: vi.fn() }));
vi.mock('../src/auth/middleware.js', () => {
  const requireUser = (req, res, next) => {
    if (req.get('authorization') !== 'Bearer learner') return res.sendStatus(403);
    req.user = { id: 'learner', role: 'user' };
    next();
  };
  return {
    requireUser,
    requirePermissions: () => [(_req, res) => res.sendStatus(403)],
    optionalUser: (_req, _res, next) => next(),
  };
});

const { default: express } = await import('express');
const { errorHandler } = await import('../src/middleware/errors.js');
const { courseBuilderRouter } = await import('../src/routes/courses/builder.js');
const { courseLearningRouter } = await import('../src/routes/courses/learning.js');
const app = express();
app.use(express.json(), courseBuilderRouter, courseLearningRouter, errorHandler);

const assessmentId = '11111111-1111-4111-8111-111111111111';
const sessionId = '22222222-2222-4222-8222-222222222222';
const startPath = `/assessments/${assessmentId}/timed-session`;
const answerPath = `${startPath}/${sessionId}/answer`;
const now = new Date('2026-12-14T12:00:00Z');
const question = {
  id: 'question', question_text: 'Pick A', options: ['A', 'B'], correct_answer_index: 0,
};
const assessment = {
  enrollment_id: 'enrollment', passing_score: 70, max_attempts: 2,
  time_limit_minutes: 5, time_per_question_seconds: 30,
};
const activeSession = {
  id: sessionId, questions: [question, { ...question, id: 'second' }], answers: [],
  passing_score: 70, question_seconds: 30, result: null,
  quiz_deadline: new Date(now.getTime() + 120_000),
  question_deadline: new Date(now.getTime() + 10_000),
};
const post = (path) => request(app).post(path).set('Authorization', 'Bearer learner');

function transaction(quiz = assessment) {
  const tx = { $queryRawUnsafe: vi.fn(), $executeRawUnsafe: vi.fn() };
  tx.$queryRawUnsafe
    .mockResolvedValueOnce(quiz ? [quiz] : [])
    .mockResolvedValueOnce([{ now }])
    .mockResolvedValueOnce([{ attempts_used: 0, next_attempt: 1 }]);
  db.$transaction.mockImplementation((work) => work(tx));
  return tx;
}

beforeEach(() => vi.clearAllMocks());

describe('timed quiz endpoints', () => {
  it('requires an authenticated learner and validates the answer payload', async () => {
    await request(app).post(startPath).send({}).expect(403);
    await post(answerPath).send({ question_index: -1, answer: 0 }).expect(422);
    expect(db.$transaction).not.toHaveBeenCalled();
  });

  it('rejects learners without access before reading any quiz session', async () => {
    const tx = transaction(null);
    await post(startPath).send({}).expect(404);
    expect(tx.$queryRawUnsafe).toHaveBeenCalledTimes(1);
  });

  it('starts with server deadlines and reveals only the current question without its answer', async () => {
    const tx = transaction();
    tx.$queryRawUnsafe.mockResolvedValueOnce([]).mockResolvedValueOnce(activeSession.questions)
      .mockResolvedValueOnce([activeSession]);
    const { body } = await post(startPath).send({}).expect(200);
    expect(body).toMatchObject({ question_index: 0, question_count: 2, question: { id: 'question' } });
    expect(body.question).not.toHaveProperty('correct_answer_index');
    expect(body).not.toHaveProperty('questions');
    expect(tx.$queryRawUnsafe).toHaveBeenLastCalledWith(
      expect.stringContaining('INSERT INTO timed_quiz_sessions'), expect.any(String), assessmentId, 'enrollment',
      expect.any(String), 70, 30, new Date(now.getTime() + 300_000), new Date(now.getTime() + 30_000),
    );
  });

  it('resumes an existing question with its original deadline', async () => {
    const tx = transaction();
    tx.$queryRawUnsafe.mockResolvedValueOnce([activeSession]);
    const { body } = await post(startPath).send({}).expect(200);
    expect(body.question_deadline).toBe(activeSession.question_deadline.toISOString());
    expect(tx.$queryRawUnsafe).toHaveBeenCalledTimes(4);
  });

  it('samples an accommodation-timed pool once and keeps its answers out of the response', async () => {
    const tx = transaction({ ...assessment, question_pool_size: 1, time_percent: 150 });
    tx.$queryRawUnsafe.mockResolvedValueOnce([]).mockResolvedValueOnce(activeSession.questions)
      .mockImplementationOnce(async (_sql, _id, _assessment, _enrollment, questions, _passing, seconds, end, currentEnd) => [{
        ...activeSession, questions: JSON.parse(questions), question_seconds: seconds, quiz_deadline: end, question_deadline: currentEnd,
      }]);
    const { body } = await post(startPath).send({}).expect(200);
    expect(body.question_count).toBe(1);
    expect(body.question).not.toHaveProperty('correct_answer_index');
    expect(body.quiz_deadline).toBe(new Date(now.getTime() + 450_000).toISOString());
    expect(body.question_deadline).toBe(new Date(now.getTime() + 45_000).toISOString());
  });

  it('locks a late question as skipped and opens the next question', async () => {
    const tx = transaction();
    tx.$queryRawUnsafe.mockResolvedValueOnce([{ ...activeSession, question_deadline: now }]);
    const { body } = await post(answerPath).send({ question_index: 0, answer: 0 }).expect(200);
    expect(body).toMatchObject({ question_index: 1, question: { id: 'second' } });
    expect(tx.$executeRawUnsafe).toHaveBeenCalledWith(
      expect.stringContaining('SET answers='), sessionId, '[null]', new Date(now.getTime() + 30_000),
    );
  });

  it('discards repeated answers for a prior question even after the current question expires', async () => {
    const tx = transaction();
    tx.$queryRawUnsafe.mockResolvedValueOnce([{ ...activeSession, answers: [0], question_deadline: now }]);
    const { body } = await post(answerPath).send({ question_index: 0, answer: 0 }).expect(200);
    expect(body.question_index).toBe(1);
    expect(tx.$executeRawUnsafe).not.toHaveBeenCalled();
  });

  it('finishes an expired quiz with only accepted answers and counts the attempt', async () => {
    const tx = transaction();
    tx.$queryRawUnsafe.mockResolvedValueOnce([{ ...activeSession, answers: [0], quiz_deadline: now }])
      .mockResolvedValueOnce([{ score_percent: 50, passed: false, attempt_number: 1 }]);
    const { body } = await post(answerPath).send({ question_index: 1, answer: 0 }).expect(200);
    expect(body.result).toMatchObject({ score_percent: 50, attempts_remaining: 1, results: [] });
    expect(tx.$queryRawUnsafe).toHaveBeenLastCalledWith(
      expect.stringContaining('INSERT INTO quiz_attempts'), expect.any(String), 'enrollment', assessmentId,
      'learner', '[0,null]', 50, false, 1,
    );
  });

  it('returns the stored result when a final submission is retried', async () => {
    const tx = transaction();
    const result = { passed: true, score_percent: 100, attempt_number: 1 };
    tx.$queryRawUnsafe.mockResolvedValueOnce([{ ...activeSession, result }]);
    const { body } = await post(answerPath).send({ question_index: 1, answer: 0 }).expect(200);
    expect(body.result).toEqual(result);
    expect(tx.$executeRawUnsafe).not.toHaveBeenCalled();
    expect(tx.$queryRawUnsafe).toHaveBeenCalledTimes(4);
  });

  it('preserves course-builder permissions and prevents timed quiz bulk submission', async () => {
    await post(`/assessments/${assessmentId}/questions`).send({}).expect(403);
    transaction();
    await post(`/assessments/${assessmentId}/submit`).send({ answers: [0] }).expect(409);
  });
});
