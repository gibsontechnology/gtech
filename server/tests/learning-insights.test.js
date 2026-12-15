import { expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import { errorHandler } from '../src/middleware/errors.js';

const db = vi.hoisted(() => ({ $queryRawUnsafe: vi.fn() }));
vi.mock('../src/lib/prisma.js', () => ({ prisma: db }));
vi.mock('../src/auth/middleware.js', () => ({
  requireUser: (_q, s) => s.sendStatus(403),
  requirePermissions: () => [(q, s, next) => {
    if (!q.get('authorization')) return s.sendStatus(403);
    q.user = { role: 'admin', id: 'admin' };
    next();
  }],
}));
const { learnerFollowUp, recommendCourseLessons } = await import('../src/services/learning-insights.js');
const { courseCohortsRouter } = await import('../src/routes/courses/cohorts.js');
const app = express().use(express.json(), courseCohortsRouter, errorHandler);
const id = '11111111-1111-4111-8111-111111111111';
const posts = `/admin/${id}/cohorts/${id}/posts`;

it('distinguishes actionable practice and inactivity from work awaiting a grade', () => {
  const now = new Date('2026-12-14T00:00Z');
  const old = '2026-11-30T00:00Z';
  expect(learnerFollowUp('active', old, now, [{ status: 'awaiting_grade' }], [])).toEqual(['no_recorded_activity']);
  expect(learnerFollowUp('active', '2026-12-13T00:00Z', now, [{ status: 'failed' }], [])).toEqual(['practice_needed']);
  expect(learnerFollowUp('completed', old, now, [{ status: 'failed' }], [])).toEqual([]);
});

it('keeps the highest ranked recommendation per course', () => {
  const lesson = { course_id: 'course', course_title: 'Physics', lesson_id: 'a', lesson_title: 'Vectors', reason: 'retry', skill: 'Measurement' };
  expect(recommendCourseLessons([lesson, { ...lesson, lesson_id: 'b' }])).toEqual([lesson]);
});

it('rejects invalid calendar dates and non-HTTPS meeting links', async () => {
  const body = { kind: 'live_session', title: 'Lab tour', starts_at: '2026-12-14T12:00:00Z', ends_at: '2026-12-14T13:00:00Z' };
  db.$queryRawUnsafe.mockResolvedValue([{ course_id: id }]);
  await request(app).post(posts).set('authorization', 'Bearer staff').send({ ...body, ends_at: body.starts_at }).expect(422);
  await request(app).post(posts).set('authorization', 'Bearer staff').send({ ...body, meeting_url: 'http://example.test/meet' }).expect(422);
  expect(db.$queryRawUnsafe.mock.calls.every(([sql]) => sql.startsWith('SELECT id course_id'))).toBe(true);
});
