import { expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import { errorHandler } from '../src/middleware/errors.js';

const db = vi.hoisted(() => ({ $queryRawUnsafe: vi.fn() }));
vi.mock('../src/lib/prisma.js', () => ({ prisma: db }));
vi.mock('../src/auth/middleware.js', () => ({
  requireUser: (q, s, next) => {
    if (!q.get('authorization')) return s.sendStatus(403);
    q.user = { id: 'learner', role: 'user' };
    return next();
  },
  requirePermissions: () => [(q, s, next) => {
    if (q.get('authorization') !== 'Bearer staff') return s.sendStatus(403);
    q.user = { id: 'instructor', role: 'user' };
    return next();
  }],
}));

const { learningPathsRouter } = await import('../src/routes/courses/learning-paths.js');
const { learningPathProgress, openLearningPathStep } = await import('../src/services/learning-paths.js');
const app = express().use(express.json(), learningPathsRouter, errorHandler);
const id = '11111111-1111-4111-8111-111111111111';
const step = { course_id: id, course_title: 'Course', is_published: true, requires_previous: true };

it('accounts for earlier completions and supports independent steps', () => {
  const progress = learningPathProgress([
    { ...step, enrollment_status: 'completed', requires_previous: false },
    { ...step, enrollment_status: 'active' },
    step,
    { ...step, requires_previous: false },
  ]);
  expect(progress.steps.map((item) => item.status)).toEqual(['completed', 'in_progress', 'locked', 'ready']);
  expect(progress).toMatchObject({ completed: 1, next_step: 1 });
});

it('hides unpublished course metadata', () => {
  expect(learningPathProgress([{ ...step, is_published: false }]).steps[0]).toMatchObject({
    course_id: null, title: 'Unavailable course', status: 'unavailable',
  });
});

it('validates instructor scope and rejects duplicate courses', async () => {
  const payload = { title: 'Path', steps: [{ course_id: id }] };
  await request(app).post('/paths/manage').send(payload).expect(403);
  await request(app).post('/paths/manage').set('authorization', 'Bearer staff')
    .send({ ...payload, steps: [...payload.steps, ...payload.steps] }).expect(422);
  db.$queryRawUnsafe.mockResolvedValueOnce([]).mockResolvedValueOnce([]);
  await request(app).post('/paths/manage').set('authorization', 'Bearer staff').send(payload).expect(403);
});

it('requires membership and the current revision before opening a step', async () => {
  const path = { published: true, revision: 2, joined_at: '2026-12-14', steps: [
    { ...step, requires_previous: false }, step,
  ] };
  db.$queryRawUnsafe.mockResolvedValueOnce([{ ...path, joined_at: null }]).mockResolvedValue([path]);
  await expect(openLearningPathStep(id, 'learner', 0, 2)).rejects.toMatchObject({ status: 404 });
  await expect(openLearningPathStep(id, 'learner', 0, 1)).rejects.toMatchObject({ status: 409 });
  await expect(openLearningPathStep(id, 'learner', 1, 2)).rejects.toMatchObject({ status: 409 });
  await expect(openLearningPathStep(id, 'learner', 0, 2)).resolves.toEqual({ course_id: id, enrolled: false });
});
