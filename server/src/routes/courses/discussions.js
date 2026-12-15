import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { requireUser } from '../../auth/middleware.js';
import { asyncHandler } from '../../lib/http-error.js';
import { deleteDiscussion, discussionInbox, listDiscussion, markDiscussionRead, postDiscussion } from '../../services/discussions.js';
import { uuid } from './common.js';

export const discussionsRouter = Router();
const limit = rateLimit({ windowMs: 60_000, limit: 60, keyGenerator: (q) => String(q.user.id), standardHeaders: true, legacyHeaders: false });
const commentLimit = rateLimit({ windowMs: 60_000, limit: 10, keyGenerator: (q) => String(q.user.id), standardHeaders: true, legacyHeaders: false });
const discussionPath = '/:course_id/lessons/:lesson_id/comments';
const privateJson = (response, body) => response.set('Cache-Control', 'private, no-store').json(body);
const discussionIds = z.object({ course_id: uuid, lesson_id: uuid });
const createBody = z.object({
  content: z.string().trim().min(1).max(10000),
  parent_comment_id: uuid.nullable().optional(),
  mention_ids: z.array(uuid).max(5).default([]),
});

discussionsRouter.get(discussionPath, requireUser, limit, asyncHandler(async (q, s) => {
  const { course_id, lesson_id } = discussionIds.parse(q.params);
  privateJson(s, await listDiscussion(course_id, lesson_id, q.user));
}));
discussionsRouter.post(discussionPath, requireUser, commentLimit, asyncHandler(async (q, s) => {
  const { course_id, lesson_id } = discussionIds.parse(q.params);
  s.status(201).json(await postDiscussion(course_id, lesson_id, q.user, createBody.parse(q.body)));
}));
discussionsRouter.delete('/comments/:comment_id', requireUser, limit, asyncHandler(async (q, s) => {
  await deleteDiscussion(uuid.parse(q.params.comment_id), q.user);
  s.status(204).end();
}));
discussionsRouter.get('/my/discussion-inbox', requireUser, limit, asyncHandler(async (q, s) => {
  privateJson(s, await discussionInbox(q.user));
}));
discussionsRouter.patch('/my/discussion-inbox/read', requireUser, limit, asyncHandler(async (q, s) => {
  const { comment_id } = z.object({ comment_id: uuid.nullable() }).parse(q.body);
  await markDiscussionRead(String(q.user.id), comment_id);
  s.status(204).end();
}));
