import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { requirePermissions, requireUser } from '../../auth/middleware.js';
import { asyncHandler } from '../../lib/http-error.js';
import { requireManagedCourse } from '../../services/course-access.js';
import { addCohortPost, createCohort, deleteCohortPost, learnerCohorts, listCohorts, setCohortMember } from '../../services/cohorts.js';
import { uuid } from './common.js';
import { configureCohortRegistration, listCohortRegistration, setCohortRegistration } from '../../services/cohort-registration.js';

export const courseCohortsRouter = Router();
const base = '/admin/:course_id/cohorts';
const uid = (q) => String(q.user.id);
const limit = rateLimit({ windowMs: 60_000, limit: 60, keyGenerator: uid, standardHeaders: true, legacyHeaders: false });
const staff = [
  ...requirePermissions('manage_courses', 'manage_own_courses'), limit,
  asyncHandler(async (q, _s, next) => { uuid.parse(q.params.course_id); next(); }),
  requireManagedCourse('course', 'course_id'),
];
const postBase = { title: z.string().trim().min(1).max(160), body: z.string().trim().max(6000).default('') };
const calendarPost = z.discriminatedUnion('kind', [
  z.object({ ...postBase, kind: z.literal('announcement') }),
  z.object({
    ...postBase, kind: z.enum(['live_session', 'office_hours']),
    starts_at: z.iso.datetime({ offset: true }).transform((value) => new Date(value)),
    ends_at: z.iso.datetime({ offset: true }).transform((value) => new Date(value)),
    meeting_url: z.url({ protocol: /^https$/ }).max(2048).optional(),
  }),
]).refine((post) => post.kind === 'announcement' || post.ends_at > post.starts_at, 'End time must follow start time.');
const privateResponse = (s, body) => s.set('Cache-Control', 'private, no-store').json(body);

courseCohortsRouter.get('/my/cohorts', requireUser, limit, asyncHandler(async (q, s) => {
  privateResponse(s, await learnerCohorts(uid(q)));
}));
const timestamp = z.iso.datetime({ offset: true }).nullable();
const registration = z.object({
  self_registration: z.boolean(), registration_open: timestamp, registration_close: timestamp,
  seat_limit: z.number().int().min(1).max(10000).nullable(),
}).refine(x => !x.registration_open || !x.registration_close || Date.parse(x.registration_close) > Date.parse(x.registration_open),
  'Registration close must follow registration open.');
courseCohortsRouter.put(`${base}/:cohort_id/registration`, ...staff, asyncHandler(async (q,s) => {
  await configureCohortRegistration(q.params.course_id, uuid.parse(q.params.cohort_id), registration.parse(q.body));
  s.status(204).end();
}));
courseCohortsRouter.get('/:course_id/cohort-registration', requireUser, limit, asyncHandler(async (q,s) => {
  privateResponse(s, await listCohortRegistration(uuid.parse(q.params.course_id), uid(q)));
}));
courseCohortsRouter.put('/:course_id/cohort-registration/:cohort_id', requireUser, limit, asyncHandler(async (q,s) => {
  const { join } = z.object({ join: z.boolean() }).parse(q.body);
  privateResponse(s, await setCohortRegistration(uuid.parse(q.params.course_id), uuid.parse(q.params.cohort_id), uid(q), join));
}));
courseCohortsRouter.get(base, ...staff, asyncHandler(async (q, s) => {
  privateResponse(s, await listCohorts(q.params.course_id));
}));
courseCohortsRouter.post(base, ...staff, asyncHandler(async (q, s) => {
  const { title } = z.object({ title: z.string().trim().min(1).max(120) }).parse(q.body);
  s.status(201).json(await createCohort(q.params.course_id, title));
}));
courseCohortsRouter.put(`${base}/:cohort_id/members/:enrollment_id`, ...staff, asyncHandler(async (q, s) => {
  const { include } = z.object({ include: z.boolean() }).parse(q.body);
  await setCohortMember(q.params.course_id, uuid.parse(q.params.cohort_id), uuid.parse(q.params.enrollment_id), include);
  s.sendStatus(204);
}));
courseCohortsRouter.post(`${base}/:cohort_id/posts`, ...staff, asyncHandler(async (q, s) => {
  s.status(201).json(await addCohortPost(q.params.course_id, uuid.parse(q.params.cohort_id), calendarPost.parse(q.body)));
}));
courseCohortsRouter.delete(`${base}/:cohort_id/posts/:post_id`, ...staff, asyncHandler(async (q, s) => {
  await deleteCohortPost(q.params.course_id, uuid.parse(q.params.cohort_id), uuid.parse(q.params.post_id));
  s.sendStatus(204);
}));
