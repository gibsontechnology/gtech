import { beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import { errorHandler } from '../src/middleware/errors.js';

const db = vi.hoisted(() => ({ $queryRawUnsafe: vi.fn(), $transaction: vi.fn() }));
vi.mock('../src/lib/prisma.js', () => ({ prisma: db }));
vi.mock('../src/auth/middleware.js', () => {
  const requireUser = (q, s, next) => {
    if (!q.get('authorization')) return s.sendStatus(403);
    q.user = { id: '11111111-1111-4111-8111-111111111111', role: 'user' };
    return next();
  };
  return { requireUser, requirePermissions: () => [requireUser, (_q, s) => s.sendStatus(403)] };
});

const { courseAssignmentsRouter } = await import('../src/routes/courses/assignments.js');
const { assignmentGrade, gradeAssignment, submitAssignment } = await import('../src/services/assignments.js');
const app = express().use(express.json(), courseAssignmentsRouter, errorHandler);
const assessment = '22222222-2222-4222-8222-222222222222';
const submission = '33333333-3333-4333-8333-333333333333';
const file = '44444444-4444-4444-8444-444444444444';
const learner = '11111111-1111-4111-8111-111111111111';
const submissionsPath = `/assessments/${assessment}/submissions`;
const filesPath = `/assignment-submissions/${submission}/my-attachments/${file}`;
const auth = (call) => call.set('Authorization', 'Bearer learner');
const rubric = [{ title: 'Analysis', max_points: 30 }, { title: 'Clarity', max_points: 10 }];

beforeEach(() => vi.resetAllMocks());

describe('assignment attachment access', () => {
  it('requires authentication and refuses learner access to staff downloads', async () => {
    await request(app).get(filesPath).expect(403);
    await auth(request(app).get(filesPath.replace('/my-attachments/', '/attachments/'))).expect(403);
    expect(db.$queryRawUnsafe).not.toHaveBeenCalled();
  });

  it('queries the file within its submission and the authenticated owner', async () => {
    db.$queryRawUnsafe.mockResolvedValueOnce([]);
    await auth(request(app).get(filesPath)).expect(404);
    expect(db.$queryRawUnsafe).toHaveBeenCalledWith(expect.stringContaining('sub.user_id=$3::uuid'), submission, file, learner);
  });

  it('serves a private forced download without disclosing file bytes in metadata', async () => {
    db.$queryRawUnsafe.mockResolvedValueOnce([{ filename: 'response.txt', content: new Uint8Array([65, 66]) }]);
    const response = await auth(request(app).get(filesPath)).expect(200);
    expect(response.headers['content-disposition']).toContain('attachment;');
    expect(response.headers['cache-control']).toContain('no-store');
    expect(response.body).toEqual(Buffer.from('AB'));
  });

  it('supports file-only submissions and rejects disallowed uploads before persistence', async () => {
    await auth(request(app).post(submissionsPath)).attach('attachments', Buffer.from('script'), 'script.html').expect(415);
    expect(db.$transaction).not.toHaveBeenCalled();
    const tx = { $queryRawUnsafe: vi.fn(), $executeRawUnsafe: vi.fn() };
    tx.$queryRawUnsafe.mockResolvedValueOnce([{ enrollment_id: 'enrollment', rubric, passing_score: 70 }])
      .mockResolvedValueOnce([]).mockResolvedValueOnce([{ id: submission, revision: 1 }]);
    db.$transaction.mockImplementation((work) => work(tx));
    const response = await auth(request(app).post(submissionsPath)).attach('attachments', Buffer.from('response'), 'response.txt').expect(201);
    expect(response.body.attachments).toEqual([{ id: expect.any(String), filename: 'response.txt', size_bytes: 8 }]);
    expect(tx.$executeRawUnsafe).toHaveBeenCalledTimes(2);
  });
});

describe('rubric and revision integrity', () => {
  it('uses weighted points and rejects grades outside the original rubric', () => {
    expect(assignmentGrade(rubric, [30, 0])).toBe(75);
    expect(assignmentGrade([], undefined, 0)).toBe(0);
    expect(() => assignmentGrade(rubric, [31, 0])).toThrow('within its maximum');
    expect(() => assignmentGrade(rubric, undefined, 100)).toThrow('within its maximum');
  });

  it('refuses to grade or replace a stale revision', async () => {
    const tx = { $queryRawUnsafe: vi.fn(), $executeRawUnsafe: vi.fn() };
    db.$transaction.mockImplementation((work) => work(tx));
    tx.$queryRawUnsafe.mockResolvedValueOnce([{ revision: 2, status: 'submitted', rubric }]);
    await expect(gradeAssignment(submission, learner, { revision: 1, criterion_scores: [30, 0] })).rejects.toMatchObject({ status: 409 });
    tx.$queryRawUnsafe.mockResolvedValueOnce([{ enrollment_id: 'enrollment', rubric, passing_score: 70 }])
      .mockResolvedValueOnce([{ revision: 2, status: 'submitted' }]);
    await expect(submitAssignment(assessment, learner, { submission: 'updated', expectedRevision: 1, files: [] })).rejects.toMatchObject({ status: 409 });
    expect(tx.$executeRawUnsafe).not.toHaveBeenCalled();
  });
});
