import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { requireUser, requirePermissions } from '../../auth/middleware.js';
import { asyncHandler, HttpError } from '../../lib/http-error.js';
import {
  joinLearningPath, listManagedPaths, listPublicPaths, openLearningPathStep, readLearnerPaths, saveLearningPath,
} from '../../services/learning-paths.js';
import { uuid } from './common.js';

export const learningPathsRouter = Router();
const staff = requirePermissions('manage_courses', 'manage_own_courses');
const uid = (q) => String(q.user.id);
const limit = rateLimit({
  windowMs: 60_000, limit: 40, keyGenerator: uid, standardHeaders: true, legacyHeaders: false,
  message: { detail: 'Too many learning path requests. Please try again shortly.' },
});
const pathBody = z.object({
  title: z.string().trim().min(1).max(160),
  description: z.string().trim().max(3000).default(''),
  published: z.boolean().default(false),
  steps: z.array(z.object({ course_id: uuid.transform((id) => id.toLowerCase()), requires_previous: z.boolean().default(true) }))
    .min(1).max(30).refine((steps) => new Set(steps.map((step) => step.course_id)).size === steps.length, 'Each course can only appear once.'),
});
const updateBody = pathBody.extend({ revision: z.number().int().min(1).max(2_147_483_646) });
const privateJson = (s, data) => s.set('Cache-Control', 'private, no-store').json(data);

learningPathsRouter.get('/paths', asyncHandler(async (_q, s) => s.json(await listPublicPaths())));
learningPathsRouter.get('/paths/mine', requireUser, limit, asyncHandler(async (q, s) => privateJson(s, await readLearnerPaths(uid(q)))));
learningPathsRouter.get('/paths/manage', ...staff, limit, asyncHandler(async (q, s) => privateJson(s, await listManagedPaths(q.user))));
learningPathsRouter.post('/paths/manage', ...staff, limit, asyncHandler(async (q, s) => {
  s.status(201).json(await saveLearningPath(q.user, null, pathBody.parse(q.body)));
}));
learningPathsRouter.put('/paths/manage/:path_id', ...staff, limit, asyncHandler(async (q, s) => {
  s.json(await saveLearningPath(q.user, uuid.parse(q.params.path_id), updateBody.parse(q.body)));
}));
learningPathsRouter.get('/paths/:path_id', requireUser, limit, asyncHandler(async (q, s) => {
  const [path] = await readLearnerPaths(uid(q), uuid.parse(q.params.path_id));
  if (!path) throw new HttpError(404, 'Learning path not found.');
  privateJson(s, path);
}));
learningPathsRouter.post('/paths/:path_id/join', requireUser, limit, asyncHandler(async (q, s) => {
  privateJson(s, await joinLearningPath(uuid.parse(q.params.path_id), uid(q)));
}));
learningPathsRouter.get('/paths/:path_id/steps/:position', requireUser, limit, asyncHandler(async (q, s) => {
  const index = z.coerce.number().int().min(0).max(29).parse(q.params.position);
  const revision = z.coerce.number().int().positive().parse(q.query.revision);
  privateJson(s, await openLearningPathStep(uuid.parse(q.params.path_id), uid(q), index, revision));
}));
