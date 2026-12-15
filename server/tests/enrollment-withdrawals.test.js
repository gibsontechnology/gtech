import { beforeEach, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import { errorHandler } from '../src/middleware/errors.js';

const db = vi.hoisted(() => ({ $queryRawUnsafe: vi.fn(), $transaction: vi.fn() }));
vi.mock('../src/lib/prisma.js', () => ({ prisma: db }));
vi.mock('../src/auth/middleware.js', () => ({
  requirePermissions: () => [(q, s, next) => {
    const role = q.get('authorization');
    if (!role) return s.sendStatus(401);
    if (role !== 'Bearer admin' && role !== 'Bearer instructor') return s.sendStatus(403);
    q.user = { id: actorId, role: role === 'Bearer admin' ? 'admin' : 'user' };
    next();
  }],
}));

const { courseCatalogRouter } = await import('../src/routes/courses/catalog.js');
const app = express().use(express.json(), courseCatalogRouter, errorHandler);
const enrollmentId = '11111111-1111-4111-8111-111111111111';
const courseId = '22222222-2222-4222-8222-222222222222';
const actorId = '33333333-3333-4333-8333-333333333333';
const path = '/admin/enrollments/' + enrollmentId;
const withdraw = (role = 'admin') => request(app).patch(path + '/withdraw').set('authorization', 'Bearer ' + role);
const withdrawn = { id: enrollmentId, status: 'dropped', withdrawn_at: '2026-12-15T12:00:00Z', withdrawal_reason: 'Requested by learner' };

beforeEach(() => {
  vi.resetAllMocks();
  db.$queryRawUnsafe.mockResolvedValue([{ course_id: courseId }]);
});

it('locks the enrollment, records the original withdrawal and makes retries idempotent', async () => {
  const tx = { $queryRawUnsafe: vi.fn()
    .mockResolvedValueOnce([{ id: enrollmentId, status: 'active' }])
    .mockResolvedValueOnce([withdrawn])
    .mockResolvedValueOnce([withdrawn]) };
  db.$transaction.mockImplementation((work) => work(tx));
  await withdraw().send({ reason: ' Requested by learner ' }).expect(200, withdrawn);
  await withdraw().send({ reason: 'Retry' }).expect(200, withdrawn);
  expect(tx.$queryRawUnsafe).toHaveBeenNthCalledWith(1, expect.stringContaining('FOR UPDATE'), enrollmentId);
  expect(tx.$queryRawUnsafe).toHaveBeenNthCalledWith(2, expect.stringContaining('UPDATE enrollments'),
    enrollmentId, actorId, withdrawn.withdrawal_reason);
  expect(tx.$queryRawUnsafe).toHaveBeenCalledTimes(3);
});

it('checks authentication, course scope and input before modifying an enrollment', async () => {
  await request(app).patch(path + '/withdraw').send({}).expect(401);
  await withdraw('learner').send({}).expect(403);
  db.$queryRawUnsafe.mockResolvedValueOnce([{ course_id: courseId }]).mockResolvedValueOnce([]).mockResolvedValueOnce([]);
  await withdraw('instructor').send({}).expect(403);
  await withdraw().send({ reason: 'a'.repeat(501) }).expect(422);
  await request(app).patch('/admin/enrollments/bad/withdraw').set('authorization', 'Bearer admin').send({}).expect(422);
  expect(db.$transaction).not.toHaveBeenCalled();
});

it('uses the withdrawal policy for legacy removal and protects completed enrollments', async () => {
  const tx = { $queryRawUnsafe: vi.fn()
    .mockResolvedValueOnce([{ id: enrollmentId, status: 'completed' }])
    .mockResolvedValueOnce([{ id: enrollmentId, status: 'active' }])
    .mockResolvedValueOnce([{ ...withdrawn, withdrawal_reason: null }]) };
  db.$transaction.mockImplementation((work) => work(tx));
  await withdraw().send({}).expect(409);
  await request(app).delete(path).set('authorization', 'Bearer admin').expect(204);
  expect(tx.$queryRawUnsafe).toHaveBeenNthCalledWith(3, expect.stringContaining('UPDATE enrollments'), enrollmentId, actorId, null);
});
