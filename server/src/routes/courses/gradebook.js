import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { requirePermissions } from '../../auth/middleware.js';
import { asyncHandler } from '../../lib/http-error.js';
import { requireManagedCourse } from '../../services/course-access.js';
import { getCourseGradebook, saveCourseCompetencies, saveGradebookSettings } from '../../services/gradebook.js';
import { getCourseEngagement, listEngagementSnapshots } from '../../services/course-engagement.js';
import { uuid } from './common.js';

export const courseGradebookRouter = Router();
const permissions = requirePermissions('manage_courses', 'manage_own_courses');
const limit = rateLimit({
  windowMs: 60_000, limit: 30, keyGenerator: (q) => String(q.user.id),
  standardHeaders: true, legacyHeaders: false,
  message: { detail: 'Too many gradebook requests. Please try again shortly.' },
});
const validateCourseId = asyncHandler(async (q, _s, next) => {
  uuid.parse(q.params.course_id);
  next();
});
const staff = [...permissions, limit, validateCourseId, requireManagedCourse('course', 'course_id')];

const rosterQuery = z.object({
  page: z.coerce.number().int().min(1).max(1_000_000).default(1),
  page_size: z.coerce.number().int().min(5).max(50).default(20),
  search: z.string().trim().max(100).default(''),
  include_withdrawn: z.enum(['true', 'false']).default('false').transform((value) => value === 'true'),
});
const percent = z.number().int().min(0).max(100);
const settingsBody = z.object({
  weights: z.object({ quiz: percent, assignment: percent, project: percent }).refine(
    ({ quiz, assignment, project }) => quiz + assignment + project === 100,
    'Category weights must add up to 100%.',
  ),
  mastery_threshold: percent,
  revision: z.number().int().min(0).max(2_147_483_646),
});

courseGradebookRouter.get('/admin/:course_id/gradebook', ...staff, asyncHandler(async (q, s) => {
  const { page, page_size, search, include_withdrawn } = rosterQuery.parse(q.query);
  s.set('Cache-Control', 'private, no-store');
  s.json(await getCourseGradebook(q.params.course_id, {
    page, pageSize: page_size, search, includeWithdrawn: include_withdrawn,
  }));
}));

courseGradebookRouter.patch('/admin/:course_id/gradebook/settings', ...staff, asyncHandler(async (q, s) => {
  s.json(await saveGradebookSettings(q.params.course_id, settingsBody.parse(q.body)));
}));

courseGradebookRouter.get('/admin/:course_id/gradebook/engagement', ...staff, asyncHandler(async (q, s) => {
  s.set('Cache-Control', 'private, no-store').json(await getCourseEngagement(q.params.course_id));
}));

courseGradebookRouter.get('/admin/:course_id/gradebook/engagement/history', ...staff, asyncHandler(async (q, s) => {
  s.set('Cache-Control', 'private, no-store').json(await listEngagementSnapshots(q.params.course_id));
}));

const competencyBody = z.object({
  revision: z.number().int().min(0).max(2_147_483_646),
  competencies: z.array(z.object({
    id: uuid.transform((id) => id.toLowerCase()),
    title: z.string().trim().min(1).max(120),
    description: z.string().trim().max(1000),
    assessment_ids: z.array(uuid.transform((id) => id.toLowerCase())).min(1).max(30)
      .refine((ids) => new Set(ids).size === ids.length, 'Select each assessment only once.'),
  })).max(30).refine((items) => new Set(items.map(({ id }) => id)).size === items.length, 'Competency IDs must be unique.'),
});

courseGradebookRouter.put('/admin/:course_id/gradebook/competencies', ...staff, asyncHandler(async (q, s) => {
  s.json(await saveCourseCompetencies(q.params.course_id, competencyBody.parse(q.body)));
}));
