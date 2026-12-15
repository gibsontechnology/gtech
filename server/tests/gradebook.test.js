import { beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import { errorHandler } from '../src/middleware/errors.js';

const db = vi.hoisted(() => ({ $queryRawUnsafe: vi.fn(), $transaction: vi.fn() }));
vi.mock('../src/lib/prisma.js', () => ({ prisma: db }));
vi.mock('../src/auth/middleware.js', () => ({
  requirePermissions: () => [(q, s, next) => {
    const role = q.get('authorization');
    if (!['Bearer admin', 'Bearer instructor'].includes(role)) return s.sendStatus(403);
    q.user = { id: 'instructor', role: role === 'Bearer admin' ? 'admin' : 'user' };
    next();
  }],
}));

const { courseGradebookRouter } = await import('../src/routes/courses/gradebook.js');
const { competencyProgress, summarizeGradebookLearner } = await import('../src/services/gradebook.js');
const app = express().use(express.json(), courseGradebookRouter, errorHandler);
const courseId = '11111111-1111-4111-8111-111111111111';
const path = `/admin/${courseId}/gradebook`;
const auth = (call, role = 'admin') => call.set('authorization', `Bearer ${role}`);
const settings = { weights: { quiz: 60, assignment: 30, project: 10 }, mastery_threshold: 80, revision: 0 };
const enrolled = new Date('2026-12-01T12:00:00Z');
const now = new Date('2026-12-14T12:00:00Z');
const assessments = [
  { id: 'quiz', category: 'quiz', required: true },
  { id: 'assignment', category: 'assignment', required: false },
  { id: 'project', category: 'project', required: true, available_after_days: 20 },
];

beforeEach(() => vi.resetAllMocks());

it('distinguishes demonstrated, pending, failed and removed competency evidence', () => {
  const definitions = [
    { id: 'verified', assessment_ids: ['quiz'] },
    { id: 'practice', assessment_ids: ['quiz', 'project'] },
    { id: 'pending', assessment_ids: ['assignment'] },
    { id: 'removed', assessment_ids: ['removed'] },
  ];
  expect(competencyProgress(definitions, [
    { assessment_id: 'quiz', status: 'passed' },
    { assessment_id: 'project', status: 'failed' },
    { assessment_id: 'assignment', status: 'awaiting_grade' },
  ])).toEqual([
    { id: 'verified', passed: 1, total: 1, status: 'demonstrated' },
    { id: 'practice', passed: 1, total: 2, status: 'needs_practice' },
    { id: 'pending', passed: 0, total: 1, status: 'pending' },
    { id: 'removed', passed: 0, total: 1, status: 'needs_mapping' },
  ]);
});

it('rejects competency evidence from a different course', async () => {
  db.$queryRawUnsafe.mockResolvedValueOnce([{ course_id: courseId }]);
  const tx = { $queryRawUnsafe: vi.fn().mockResolvedValueOnce([]) };
  db.$transaction.mockImplementation((work) => work(tx));
  await auth(request(app).put(`${path}/competencies`)).send({
    revision: 0, competencies: [{ id: courseId, title: 'Skill', description: '', assessment_ids: [courseId] }],
  }).expect(422);
  expect(tx.$queryRawUnsafe).toHaveBeenCalledTimes(1);
});

describe('gradebook policy', () => {
  it('distinguishes locked, missing and awaiting grading scores from a numeric zero', () => {
    const summary = summarizeGradebookLearner(assessments, new Map([
      ['quiz', { status: 'failed', score_percent: 0 }],
      ['assignment', { status: 'awaiting_grade', score_percent: null }],
    ]), settings, enrolled, now);
    expect(summary).toMatchObject({
      weighted_score: 0, mastered: false, required_outstanding: 2,
      statuses: { failed: 1, awaiting_grade: 1, locked: 1, missing: 0 },
      category_scores: { quiz: 0, assignment: null, project: null },
    });
    expect(summarizeGradebookLearner(assessments, new Map(), settings, enrolled, now).statuses.missing).toBe(2);
  });

  it('weights category averages and requires every mandatory assessment to pass', () => {
    const records = new Map([
      ['quiz', { status: 'passed', score_percent: 100 }],
      ['assignment', { status: 'passed', score_percent: 70 }],
    ]);
    expect(summarizeGradebookLearner(assessments, records, settings, enrolled, now)).toMatchObject({
      weighted_score: 90, mastered: false, required_outstanding: 1,
    });
    records.set('project', { status: 'passed', score_percent: 80 });
    expect(summarizeGradebookLearner(assessments, records, settings, enrolled, now)).toMatchObject({
      weighted_score: 89, mastered: true, required_outstanding: 0,
    });
  });

  it('retains required pass gates for categories weighted at zero', () => {
    const policy = { ...settings, weights: { quiz: 100, assignment: 0, project: 0 } };
    const records = new Map([['project', { status: 'passed', score_percent: 100 }]]);
    expect(summarizeGradebookLearner(assessments, records, policy, enrolled, now).weighted_score).toBeNull();
    expect(summarizeGradebookLearner(assessments, new Map([
      ['quiz', { status: 'passed', score_percent: 100 }],
    ]), policy, enrolled, now)).toMatchObject({ weighted_score: 100, mastered: false });
  });
});

describe('course gradebook routes', () => {
  it('returns private monthly snapshots for the managed course', async () => {
    const snapshot = { month: '2026-12', captured_at: now.toISOString(), report: {
      total: 4, active: 2, dropped: 1, cohorts: [{ title: 'Earlier cohort title' }], competencies: [],
    } };
    const history = path + '/engagement/history';
    await request(app).get(history).expect(403);
    db.$queryRawUnsafe.mockResolvedValueOnce([{ course_id: courseId }]).mockResolvedValueOnce([]).mockResolvedValueOnce([]);
    await auth(request(app).get(history), 'instructor').expect(403);
    await auth(request(app).get('/admin/invalid/gradebook/engagement/history')).expect(422);
    db.$queryRawUnsafe.mockResolvedValueOnce([{ course_id: courseId }]).mockResolvedValueOnce([snapshot]);
    const response = await auth(request(app).get(history)).expect(200, [snapshot]);
    expect(response.headers['cache-control']).toBe('private, no-store');
    expect(db.$queryRawUnsafe).toHaveBeenLastCalledWith(expect.stringContaining('course_engagement_snapshots'), courseId);
  });

  it('includes retained grades only when withdrawn enrollments are requested', async () => {
    db.$queryRawUnsafe.mockResolvedValue([{ course_id: courseId }]);
    const tx = { $queryRawUnsafe: vi.fn().mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ total: 1, now, learners: [{ id: 'learner', status: 'dropped', enrolled_at: enrolled }] }])
      .mockResolvedValueOnce([assessments[0]])
      .mockResolvedValueOnce([{ enrollment_id: 'learner', assessment_id: 'quiz', status: 'passed', score_percent: 83 }])
      .mockResolvedValueOnce([]) };
    db.$transaction.mockImplementation((work) => work(tx));
    await auth(request(app).get(path)).query({ include_withdrawn: 'invalid' }).expect(422);
    const response = await auth(request(app).get(path)).query({ include_withdrawn: 'true' }).expect(200);
    expect(response.body.learners[0]).toMatchObject({ status: 'dropped', weighted_score: 83, follow_up: [] });
    expect(tx.$queryRawUnsafe).toHaveBeenNthCalledWith(2, expect.stringContaining("e.status='dropped'"), courseId, '', 20, 0, true);
  });

  it('returns private course, cohort, month and competency results', async () => {
    const outcome = { total: 2, active: 1, completed: 0, inactive: 1, dropped: 1, average_progress: 20, dropout_rate: 50 };
    db.$queryRawUnsafe.mockResolvedValueOnce([{ course_id: courseId }]);
    const tx = { $queryRawUnsafe: vi.fn().mockResolvedValueOnce([
      { kind: 'course', id: null, label: null, ...outcome },
      { kind: 'cohort', id: 'cohort', label: 'Group A', ...outcome },
      { kind: 'month', id: null, label: '2026-12', ...outcome },
    ]).mockResolvedValueOnce([{ id: 'competency', title: 'Measurement', eligible: 1, demonstrated: 1, needs_mapping: false }]) };
    db.$transaction.mockImplementation((work) => work(tx));
    const response = await auth(request(app).get(`${path}/engagement`)).expect(200);
    expect(response.headers['cache-control']).toBe('private, no-store');
    expect(response.body).toMatchObject({
      ...outcome, cohorts: [{ title: 'Group A' }], months: [{ month: '2026-12' }],
      competencies: [{ title: 'Measurement', demonstrated: 1 }],
    });
  });

  it('requires authentication and rejects staff outside the managed course', async () => {
    await request(app).get(path).expect(403);
    db.$queryRawUnsafe.mockResolvedValueOnce([{ course_id: courseId }]).mockResolvedValueOnce([]).mockResolvedValueOnce([]);
    await auth(request(app).get(path), 'instructor').expect(403);
    expect(db.$transaction).not.toHaveBeenCalled();
  });

  it('returns the default policy and private roster response', async () => {
    db.$queryRawUnsafe.mockResolvedValueOnce([{ course_id: courseId }]);
    const tx = { $queryRawUnsafe: vi.fn().mockResolvedValueOnce([]).mockResolvedValueOnce([{ total: 0, learners: [], now }]).mockResolvedValueOnce([]).mockResolvedValueOnce([]) };
    db.$transaction.mockImplementation((work) => work(tx));
    const response = await auth(request(app).get(path)).expect(200);
    expect(response.body).toMatchObject({ settings: { mastery_threshold: 70, revision: 0 }, total: 0, learners: [] });
    expect(response.headers['cache-control']).toBe('private, no-store');
  });

  it('validates weights and rejects a conflicting settings write', async () => {
    db.$queryRawUnsafe.mockResolvedValueOnce([{ course_id: courseId }]);
    await auth(request(app).patch(`${path}/settings`)).send({
      ...settings, weights: { quiz: 60, assignment: 60, project: 10 },
    }).expect(422);
    expect(db.$queryRawUnsafe).toHaveBeenCalledTimes(1);
    db.$queryRawUnsafe.mockResolvedValueOnce([{ course_id: courseId }]).mockResolvedValueOnce([]);
    await auth(request(app).patch(`${path}/settings`)).send(settings).expect(409);
  });
});
