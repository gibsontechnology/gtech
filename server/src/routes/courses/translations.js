import { Router } from 'express';
import { z } from 'zod';
import { requirePermissions } from '../../auth/middleware.js';
import { asyncHandler } from '../../lib/http-error.js';
import { limit10 } from '../../middleware/security.js';
import { requireManagedCourse } from '../../services/course-access.js';
import { deleteCourseTranslation, readCourseTranslations, saveCourseTranslation } from '../../services/course-translations.js';
import { uuid } from './common.js';

export const courseTranslationsRouter = Router();
const path = '/admin/:course_id/translations';
const courseId = z.object({course_id:uuid});
const keys = courseId.extend({language:z.string().max(30).refine(value => {
  try { return Intl.getCanonicalLocales(value).length === 1; } catch { return false; }
}).transform(value => Intl.getCanonicalLocales(value)[0].toLowerCase())});
const title = z.string().trim().min(1).max(200);
const translation = z.object({
  language_name:z.string().trim().min(1).max(80),
  title,
  description:z.string().trim().min(1).max(20000),
  short_description:z.string().trim().max(500).default(''),
  section_titles:z.record(z.uuid().refine(value=>value===value.toLowerCase()),title)
    .refine(titles => Object.keys(titles).length <= 200).default({}),
});
const staff = [...requirePermissions('manage_courses','manage_own_courses'),limit10];
const validate = schema => asyncHandler(async (q,_s,next) => {
  schema.parse(q.params);
  next();
});
const managed = requireManagedCourse('course','course_id');
courseTranslationsRouter.get('/:course_id/translations',limit10,asyncHandler(async(q,s) => {
  s.json(await readCourseTranslations(courseId.parse(q.params).course_id));
}));
courseTranslationsRouter.get(path,...staff,validate(courseId),managed,asyncHandler(async(q,s) => {
  s.set('Cache-Control','private, no-store').json(await readCourseTranslations(q.managedCourseId,true));
}));
courseTranslationsRouter.put(path+'/:language',...staff,validate(keys),managed,asyncHandler(async(q,s) => {
  await saveCourseTranslation(q.managedCourseId,keys.parse(q.params).language,translation.parse(q.body));
  s.status(204).end();
}));
courseTranslationsRouter.delete(path+'/:language',...staff,validate(keys),managed,asyncHandler(async(q,s) => {
  await deleteCourseTranslation(q.managedCourseId,keys.parse(q.params).language);
  s.status(204).end();
}));
