import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import multer from 'multer';
import { z } from 'zod';
import { requirePermissions, requireUser } from '../../auth/middleware.js';
import { asyncHandler, HttpError } from '../../lib/http-error.js';
import { requireManagedCourse } from '../../services/course-access.js';
import {
  getAssignmentFile, getMyAssignment, gradeAssignment, listAssignmentRevisions, listAssignmentSubmissions,
  maxAttachmentBytes, maxAttachments, setAssignmentRubric, submitAssignment,
} from '../../services/assignments.js';
import { uuid } from './common.js';
import { addSimilaritySource, assignmentSimilarity, listSimilaritySources, removeSimilaritySource } from '../../services/assignment-similarity.js';

export const courseAssignmentsRouter = Router();
for (const param of ['assessment_id', 'submission_id', 'file_id']) {
  courseAssignmentsRouter.param(param, (_q, _s, next, value) => {
    const parsed = uuid.safeParse(value);
    return next(parsed.success ? undefined : parsed.error);
  });
}
const userId = (q) => String(q.user.id);
const courseStaff = requirePermissions('manage_courses', 'manage_own_courses');
const assessmentStaff = requireManagedCourse('assessment', 'assessment_id');
const submissionStaff = requireManagedCourse('submission', 'submission_id');
const limit = rateLimit({
  windowMs: 60_000, limit: 20, keyGenerator: userId, standardHeaders: true, legacyHeaders: false,
  message: { detail: 'Too many assignment requests. Please try again shortly.' },
});
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: maxAttachmentBytes, files: maxAttachments, fields: 2, fieldSize: 400_000 },
}).array('attachments', maxAttachments);

function readAttachments(q, s, next) {
  if (!q.is('multipart/form-data')) return next();
  upload(q, s, (error) => {
    if (error?.code === 'LIMIT_FILE_SIZE') return next(new HttpError(413, 'Each attachment must be 3 MB or smaller.'));
    if (error instanceof multer.MulterError) return next(new HttpError(422, 'Upload up to three files as attachments.'));
    return next(error);
  });
}

const submissionBody = z.object({
  submission: z.string().trim().max(100_000).default(''),
  expected_revision: z.union([z.number().int().positive(), z.string().regex(/^[1-9]\d{0,8}$/).transform(Number)]).optional(),
});
const gradeBody = z.object({
  revision: z.number().int().positive(),
  score_percent: z.number().min(0).max(100).optional(),
  criterion_scores: z.array(z.number().min(0).max(1000)).max(12).optional(),
  feedback: z.string().trim().max(10_000).nullable().optional(),
});
const rubricBody = z.object({
  rubric: z.array(z.object({
    title: z.string().trim().min(1).max(120),
    description: z.string().trim().max(1000).default(''),
    max_points: z.number().int().min(1).max(1000),
  })).max(12),
});

courseAssignmentsRouter.get('/assessments/:assessment_id/submissions/me', requireUser, asyncHandler(async (q, s) => {
  s.json(await getMyAssignment(uuid.parse(q.params.assessment_id), userId(q)));
}));

courseAssignmentsRouter.post('/assessments/:assessment_id/submissions', requireUser, limit, readAttachments, asyncHandler(async (q, s) => {
  const id = uuid.parse(q.params.assessment_id);
  const { submission, expected_revision } = submissionBody.parse(q.body);
  s.status(201).json(await submitAssignment(id, userId(q), {
    submission, expectedRevision: expected_revision, files: q.files ?? [],
  }));
}));

courseAssignmentsRouter.patch('/assessments/:assessment_id/rubric', ...courseStaff, limit, assessmentStaff, asyncHandler(async (q, s) => {
  const { rubric } = rubricBody.parse(q.body);
  s.json(await setAssignmentRubric(uuid.parse(q.params.assessment_id), rubric));
}));

courseAssignmentsRouter.get('/assessments/:assessment_id/submissions', ...courseStaff, limit, assessmentStaff, asyncHandler(async (q, s) => {
  s.json(await listAssignmentSubmissions(uuid.parse(q.params.assessment_id)));
}));

courseAssignmentsRouter.get('/assignment-submissions/:submission_id/revisions', ...courseStaff, limit, submissionStaff, asyncHandler(async (q, s) => {
  s.json(await listAssignmentRevisions(uuid.parse(q.params.submission_id)));
}));

courseAssignmentsRouter.get('/assignment-submissions/:submission_id/similarity', ...courseStaff, limit, submissionStaff, asyncHandler(async (q,s) => {
  const { revision } = z.object({ revision: z.coerce.number().int().positive().max(2_147_483_647) }).parse(q.query);
  s.set('Cache-Control', 'private, no-store').json(await assignmentSimilarity(uuid.parse(q.params.submission_id), revision));
}));

const comparisonSources = '/assessments/:assessment_id/similarity-sources';
const comparisonSource = z.object({
  title: z.string().trim().min(1).max(160), body: z.string().trim().min(1).max(100000),
  source_url: z.url({ protocol: /^https$/ }).max(2048).nullable().optional(),
});
courseAssignmentsRouter.get(comparisonSources, ...courseStaff, limit, assessmentStaff, asyncHandler(async (q,s) => {
  s.set('Cache-Control','private, no-store').json(await listSimilaritySources(uuid.parse(q.params.assessment_id)));
}));
courseAssignmentsRouter.post(comparisonSources, ...courseStaff, limit, assessmentStaff, asyncHandler(async (q,s) => {
  s.status(201).json(await addSimilaritySource(uuid.parse(q.params.assessment_id), comparisonSource.parse(q.body)));
}));
courseAssignmentsRouter.delete(comparisonSources + '/:sourceId', ...courseStaff, limit, assessmentStaff, asyncHandler(async (q,s) => {
  if (!await removeSimilaritySource(uuid.parse(q.params.assessment_id),uuid.parse(q.params.sourceId))) {
    throw new HttpError(404,'Comparison source not found.');
  }
  s.status(204).end();
}));

courseAssignmentsRouter.patch('/assignment-submissions/:submission_id/grade', ...courseStaff, limit, submissionStaff, asyncHandler(async (q, s) => {
  s.json(await gradeAssignment(uuid.parse(q.params.submission_id), userId(q), gradeBody.parse(q.body)));
}));

function download(ownerOnly) {
  return asyncHandler(async (q, s) => {
    const { submission_id, file_id } = z.object({ submission_id: uuid, file_id: uuid }).parse(q.params);
    const file = await getAssignmentFile(submission_id, file_id, ownerOnly ? userId(q) : null);
    s.set('Cache-Control', 'private, no-store');
    s.attachment(file.filename).type('application/octet-stream').send(Buffer.from(file.content));
  });
}

courseAssignmentsRouter.get('/assignment-submissions/:submission_id/my-attachments/:file_id', requireUser, limit, download(true));
courseAssignmentsRouter.get('/assignment-submissions/:submission_id/attachments/:file_id', ...courseStaff, limit, submissionStaff, download(false));
