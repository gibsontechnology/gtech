import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { requirePermissions } from '../../auth/middleware.js';
import { asyncHandler, HttpError } from '../../lib/http-error.js';
import { prisma } from '../../lib/prisma.js';
import { newid,one,patchRow,uuid } from './common.js';
import { requireManagedCourse } from '../../services/course-access.js';
import { limit10 } from '../../middleware/security.js';
import { configureQuizPool, quizItemAnalysis, setQuizAccommodation } from '../../services/quiz-management.js';
import { exportQuizQuestion } from '../../services/quiz-qti.js';
import { createChoicePackage, importChoicePackage } from '../../services/qti-package.js';
import { quizQuestions } from '../../services/quiz-grading.js';
import { exportCourseStatements } from '../../services/course-xapi.js';
import { deleteOfflineFile,listOfflineFiles,maximumLessonFile,storeOfflineFile } from '../../services/course-offline-media.js';
import { readLessonAccessibility, saveLessonAccessibility } from '../../services/lesson-accessibility.js';
import { listLessonVersions, readLessonVersion, reviewLessonVersion, submitLessonVersion } from '../../services/lesson-publication.js';

export const courseBuilderRouter=Router();
const admin=requirePermissions('manage_courses','manage_own_courses');
const block=z.object({block_type:z.enum(['text','video','image','code']),order_index:z.number().int().default(0),content:z.string().nullable().optional(),language:z.string().nullable().optional(),video_url:z.string().nullable().optional(),video_caption:z.string().nullable().optional(),duration_seconds:z.number().int().nullable().optional(),image_url:z.string().nullable().optional(),image_caption:z.string().nullable().optional(),image_alt:z.string().nullable().optional()});
const assessment=z.object({assessment_type:z.enum(['quiz','assignment','project']),title:z.string(),description:z.string().nullable().optional(),instructions:z.string().nullable().optional(),is_mandatory:z.boolean().default(true),max_attempts:z.number().int().min(1).max(100).nullable().optional(),passing_score:z.number().int().min(0).max(100).nullable().optional(),time_limit_minutes:z.number().int().positive().nullable().optional(),time_per_question_seconds:z.number().int().positive().nullable().optional(),order_index:z.number().int().default(0)});
const questionFields = z.object({
  question_text: z.string().min(1), options: z.array(z.string().min(1)).min(2),
  correct_answer_index: z.number().int().nonnegative(), is_multi_select: z.boolean(),
  correct_answer_indices: z.array(z.number().int().nonnegative()).nullable().optional(),
  explanation: z.string().nullable().optional(), order_index: z.number().int(),
  max_points: z.number().int().min(1).max(100), partial_credit: z.boolean(),
});
const question = questionFields.extend({
  correct_answer_index: questionFields.shape.correct_answer_index.default(0),
  is_multi_select: questionFields.shape.is_multi_select.default(false),
  order_index: questionFields.shape.order_index.default(0),
  max_points: questionFields.shape.max_points.default(1),
  partial_credit: questionFields.shape.partial_credit.default(false),
}).superRefine((value, context) => {
  const indices = value.is_multi_select ? value.correct_answer_indices ?? [] : [value.correct_answer_index];
  if (!indices.length || new Set(indices).size !== indices.length || indices.some((index) => index >= value.options.length)) {
    context.addIssue({ code: 'custom', message: 'Choose distinct correct answers from the options list.' });
  }
  if (value.partial_credit && !value.is_multi_select) {
    context.addIssue({ code: 'custom', message: 'Partial credit requires a multi-select question.' });
  }
});
const lesson=z.object({title:z.string(),lesson_type:z.enum(['video','text','code','document','mixed']).default('mixed'),order_index:z.number().int().default(0),video_url:z.string().nullable().optional(),duration_seconds:z.number().int().nullable().optional(),content:z.string().nullable().optional(),is_preview:z.boolean().default(false),available_after_days:z.number().int().nonnegative().nullable().optional()});
const section=z.object({title:z.string(),description:z.string().nullable().optional(),order_index:z.number().int().default(0),parent_id:z.string().uuid().nullable().optional()});
const insert=async(table,parentKey,parentId,b,fields)=>{const id=newid(),jsonFields=new Set(['options','correct_answer_indices']),vals=fields.map((k)=>jsonFields.has(k)?JSON.stringify(b[k]??null):(b[k]??null)),noUpdate=['course_sections','quiz_questions'].includes(table);return (await prisma.$queryRawUnsafe(`INSERT INTO ${table}(id,${parentKey},${fields.join(',')},created_at${noUpdate?'':',updated_at'}) VALUES($1::uuid,$2::uuid,${fields.map((k,i)=>`$${i+3}${jsonFields.has(k)?'::jsonb':''}`).join(',')},NOW()${noUpdate?'':',NOW()'}) RETURNING *`,id,parentId,...vals))[0];};
courseBuilderRouter.get('/lessons/:lesson_id/blocks',...admin,requireManagedCourse('lesson','lesson_id'),asyncHandler(async(q,s)=>s.json(await prisma.$queryRawUnsafe('SELECT * FROM content_blocks WHERE lesson_id=$1::uuid ORDER BY order_index',uuid.parse(q.params.lesson_id)))));
courseBuilderRouter.post('/lessons/:lesson_id/blocks',...admin,requireManagedCourse('lesson','lesson_id'),asyncHandler(async(q,s)=>{const id=uuid.parse(q.params.lesson_id),b=block.parse(q.body);await one('SELECT id FROM lessons WHERE id=$1::uuid',id);s.status(201).json(await insert('content_blocks','lesson_id',id,b,Object.keys(block.shape)));}));
courseBuilderRouter.patch('/blocks/:block_id',...admin,requireManagedCourse('block','block_id'),asyncHandler(async(q,s)=>s.json(await patchRow('content_blocks',uuid.parse(q.params.block_id),block.partial().parse(q.body),'Content block not found'))));
courseBuilderRouter.delete('/blocks/:block_id',...admin,requireManagedCourse('block','block_id'),asyncHandler(async(q,s)=>{const n=await prisma.$executeRawUnsafe('DELETE FROM content_blocks WHERE id=$1::uuid',uuid.parse(q.params.block_id));if(!n)throw new HttpError(404,'Content block not found');s.status(204).end();}));
courseBuilderRouter.get('/lessons/:lesson_id/assessments',...admin,requireManagedCourse('lesson','lesson_id'),asyncHandler(async(q,s)=>{const rows=await prisma.$queryRawUnsafe('SELECT * FROM assessments WHERE lesson_id=$1::uuid ORDER BY order_index',uuid.parse(q.params.lesson_id));for(const a of rows)a.questions=await prisma.$queryRawUnsafe('SELECT * FROM quiz_questions WHERE assessment_id=$1::uuid ORDER BY order_index',String(a.id));s.json(rows);}));
courseBuilderRouter.post('/lessons/:lesson_id/assessments',...admin,requireManagedCourse('lesson','lesson_id'),asyncHandler(async(q,s)=>{const id=uuid.parse(q.params.lesson_id),b=assessment.parse(q.body);await one('SELECT id FROM lessons WHERE id=$1::uuid',id);const out=await insert('assessments','lesson_id',id,b,Object.keys(assessment.shape));out.questions=[];s.status(201).json(out);}));
courseBuilderRouter.patch('/assessments/:assessment_id',...admin,requireManagedCourse('assessment','assessment_id'),asyncHandler(async(q,s)=>{const out=await patchRow('assessments',uuid.parse(q.params.assessment_id),assessment.partial().parse(q.body),'Assessment not found');out.questions=await prisma.$queryRawUnsafe('SELECT * FROM quiz_questions WHERE assessment_id=$1::uuid ORDER BY order_index',String(out.id));s.json(out);}));
courseBuilderRouter.delete('/assessments/:assessment_id',...admin,requireManagedCourse('assessment','assessment_id'),asyncHandler(async(q,s)=>{const n=await prisma.$executeRawUnsafe('DELETE FROM assessments WHERE id=$1::uuid',uuid.parse(q.params.assessment_id));if(!n)throw new HttpError(404,'Assessment not found');s.status(204).end();}));
courseBuilderRouter.post('/assessments/:assessment_id/questions',...admin,requireManagedCourse('assessment','assessment_id'),asyncHandler(async(q,s)=>{const id=uuid.parse(q.params.assessment_id),b=question.parse(q.body);await one('SELECT id FROM assessments WHERE id=$1::uuid',id);s.status(201).json(await insert('quiz_questions','assessment_id',id,b,Object.keys(question.shape)));}));
courseBuilderRouter.patch('/questions/:question_id', ...admin, requireManagedCourse('question','question_id'), asyncHandler(async (q,s) => {
  const id = uuid.parse(q.params.question_id);
  const change = questionFields.partial().parse(q.body);
  const updated = await prisma.$transaction(async (tx) => {
    const [current] = await tx.$queryRawUnsafe('SELECT * FROM quiz_questions WHERE id=$1::uuid FOR UPDATE', id);
    if (!current) throw new HttpError(404, 'Question not found');
    const entries = Object.entries(change);
    if (!entries.length) return current;
    question.parse({ ...current, ...change });
    const json = new Set(['options', 'correct_answer_indices']);
    const assignments = entries.map(([key], index) => `${key}=$${index + 2}${json.has(key) ? '::jsonb' : ''}`);
    const values = entries.map(([key, value]) => json.has(key) ? JSON.stringify(value) : value);
    const [row] = await tx.$queryRawUnsafe(
      `UPDATE quiz_questions SET ${assignments.join(',')} WHERE id=$1::uuid RETURNING *`, id, ...values,
    );
    return row;
  });
  s.json(updated);
}));

const poolConfig = z.object({ question_pool_size: z.number().int().min(1).max(200).nullable() });
const accommodation = z.object({ enrollment_id: uuid, time_percent: z.number().int().min(100).max(400) });
const manageQuiz = [...admin, limit10, requireManagedCourse('assessment', 'assessment_id')];
courseBuilderRouter.get('/admin/:course_id/xapi',...admin,limit10,requireManagedCourse('course','course_id'),asyncHandler(async(q,s)=>{
  const range=z.object({from:z.iso.datetime({offset:true}),to:z.iso.datetime({offset:true})})
    .refine(({from,to})=>Date.parse(from)<Date.parse(to)&&Date.parse(to)-Date.parse(from)<=366*86400000,'Select a range up to 366 days.')
    .parse(q.query);
  const courseId=uuid.parse(q.params.course_id);
  const {statements,truncated}=await exportCourseStatements(courseId,range.from,range.to);
  if(truncated) throw new HttpError(413,'More than 5,000 learning events match. Use a narrower date range.');
  s.set('Cache-Control','private, no-store').attachment(`course-${courseId}-xapi.json`).json(statements);
}));
const qtiUpload=multer({storage:multer.memoryStorage(),limits:{fileSize:5*1024*1024,files:1,fields:0}}).single('package');
courseBuilderRouter.get('/assessments/:assessment_id/qti',...manageQuiz,asyncHandler(async(q,s)=>{
  const id=uuid.parse(q.params.assessment_id);
  const [assessment]=await prisma.$queryRawUnsafe("SELECT id FROM assessments WHERE id=$1::uuid AND assessment_type='quiz'",id);
  if(!assessment) throw new HttpError(404,'Quiz not found.');
  const content=await createChoicePackage(await quizQuestions(prisma,id));
  s.set('Cache-Control','private, no-store').attachment(`quiz-${id}.zip`).type('zip').send(content);
}));
courseBuilderRouter.post('/assessments/:assessment_id/qti',...manageQuiz,(q,s,next)=>{
  qtiUpload(q,s,error=>next(error instanceof multer.MulterError ?
    new HttpError(error.code==='LIMIT_FILE_SIZE'?413:422,'Upload a single QTI ZIP package up to 5 MB.') : error));
},asyncHandler(async(q,s)=>{
  if(!q.file?.buffer.length) throw new HttpError(422,'Choose a QTI ZIP package.');
  s.status(201).json({imported:await importChoicePackage(uuid.parse(q.params.assessment_id),q.file.buffer)});
}));
courseBuilderRouter.get('/questions/:question_id/qti', ...admin, limit10, requireManagedCourse('question','question_id'), asyncHandler(async (q,s) => {
  const id = uuid.parse(q.params.question_id);
  s.set('Cache-Control','private, no-store').attachment(`question-${id}.xml`).type('application/xml').send(await exportQuizQuestion(id));
}));
const manageLesson = [...admin, limit10, requireManagedCourse('lesson', 'lesson_id')];
const offlineUpload=multer({storage:multer.memoryStorage(),limits:{fileSize:maximumLessonFile,files:1,fields:0}}).single('file');
const offlineFiles='/lessons/:lesson_id/offline-files';
courseBuilderRouter.get(offlineFiles,...manageLesson,asyncHandler(async(q,s)=>{
  s.set('Cache-Control','private, no-store').json(await listOfflineFiles(uuid.parse(q.params.lesson_id)));
}));
courseBuilderRouter.post(offlineFiles,...manageLesson,(q,s,next)=>{
  offlineUpload(q,s,error=>next(error instanceof multer.MulterError ?
    new HttpError(error.code==='LIMIT_FILE_SIZE'?413:422,'Upload one file up to 12 MB.') : error));
},asyncHandler(async(q,s)=>{
  s.status(201).json(await storeOfflineFile(uuid.parse(q.params.lesson_id),q.file));
}));
courseBuilderRouter.delete(offlineFiles+'/:fileId',...manageLesson,asyncHandler(async(q,s)=>{
  if(!await deleteOfflineFile(uuid.parse(q.params.lesson_id),uuid.parse(q.params.fileId))) throw new HttpError(404,'Offline file not found.');
  s.status(204).end();
}));
const versionParams = z.object({ lesson_id: uuid, version_id: uuid });
courseBuilderRouter.get('/lessons/:lesson_id/versions', ...manageLesson, asyncHandler(async (q,s) => {
  s.set('Cache-Control','private, no-store').json(await listLessonVersions(uuid.parse(q.params.lesson_id)));
}));
courseBuilderRouter.post('/lessons/:lesson_id/versions', ...manageLesson, asyncHandler(async (q,s) => {
  s.status(201).json(await submitLessonVersion(uuid.parse(q.params.lesson_id), String(q.user.id)));
}));
courseBuilderRouter.get('/lessons/:lesson_id/versions/:version_id', ...manageLesson, asyncHandler(async (q,s) => {
  const { lesson_id, version_id } = versionParams.parse(q.params);
  s.set('Cache-Control','private, no-store').json(await readLessonVersion(lesson_id, version_id));
}));
courseBuilderRouter.patch('/lessons/:lesson_id/versions/:version_id', ...requirePermissions('manage_courses'), limit10,
  requireManagedCourse('lesson', 'lesson_id'), asyncHandler(async (q,s) => {
    const { lesson_id, version_id } = versionParams.parse(q.params);
    const body = z.object({ decision: z.enum(['published','rejected']), note: z.string().trim().max(500).default('') }).parse(q.body);
    s.json(await reviewLessonVersion(lesson_id, version_id, String(q.user.id), body));
  }));
const languageCode = z.string().regex(/^[a-z]{2,3}(?:-[a-z0-9]{2,8}){0,3}$/i).transform(value => value.toLowerCase());
const accessibilityFields = z.object({
  language_name: z.string().trim().min(1).max(80), transcript: z.string().trim().max(100_000),
  translated_title:z.string().trim().max(200).default(''),translated_notes:z.string().trim().max(100000).default(''),
  captions: z.string().trim().max(100_000).refine(value => /^WEBVTT(?:\r?\n|$)/.test(value) && value.includes('-->'), 'Use WebVTT captions.').nullable(),
});
courseBuilderRouter.get('/lessons/:lesson_id/accessibility', ...manageLesson, asyncHandler(async (q,s) => {
  s.set('Cache-Control','private, no-store').json(await readLessonAccessibility(uuid.parse(q.params.lesson_id)));
}));
courseBuilderRouter.put('/lessons/:lesson_id/accessibility/:language', ...manageLesson, asyncHandler(async (q,s) => {
  await saveLessonAccessibility(uuid.parse(q.params.lesson_id), languageCode.parse(q.params.language), accessibilityFields.parse(q.body));
  s.status(204).end();
}));
courseBuilderRouter.put('/assessments/:assessment_id/question-pool', ...manageQuiz, asyncHandler(async (q,s) => {
  const { question_pool_size } = poolConfig.parse(q.body);
  s.json(await configureQuizPool(uuid.parse(q.params.assessment_id), question_pool_size));
}));
courseBuilderRouter.put('/assessments/:assessment_id/accommodations', ...manageQuiz, asyncHandler(async (q,s) => {
  const { enrollment_id, time_percent } = accommodation.parse(q.body);
  await setQuizAccommodation(uuid.parse(q.params.assessment_id), q.managedCourseId, enrollment_id, time_percent);
  s.status(204).end();
}));
courseBuilderRouter.get('/assessments/:assessment_id/item-analysis', ...manageQuiz, asyncHandler(async (q,s) => {
  s.set('Cache-Control', 'private, no-store').json(await quizItemAnalysis(uuid.parse(q.params.assessment_id)));
}));

courseBuilderRouter.delete('/questions/:question_id',...admin,requireManagedCourse('question','question_id'),asyncHandler(async(q,s)=>{const n=await prisma.$executeRawUnsafe('DELETE FROM quiz_questions WHERE id=$1::uuid',uuid.parse(q.params.question_id));if(!n)throw new HttpError(404,'Question not found');s.status(204).end();}));
courseBuilderRouter.post('/sections/:section_id/lessons',...admin,requireManagedCourse('section','section_id'),asyncHandler(async(q,s)=>{const id=uuid.parse(q.params.section_id),b=lesson.parse(q.body);await one('SELECT id FROM course_sections WHERE id=$1::uuid',id);const out=await insert('lessons','section_id',id,b,Object.keys(lesson.shape));out.content_blocks=[];out.assessments=[];s.status(201).json(out);}));
courseBuilderRouter.patch('/sections/:section_id',...admin,requireManagedCourse('section','section_id'),asyncHandler(async(q,s)=>{const out=await patchRow('course_sections',uuid.parse(q.params.section_id),section.partial().parse(q.body),'Section not found');out.lessons=[];out.sub_sections=[];s.json(out);}));
courseBuilderRouter.delete('/sections/:section_id',...admin,requireManagedCourse('section','section_id'),asyncHandler(async(q,s)=>{const n=await prisma.$executeRawUnsafe('DELETE FROM course_sections WHERE id=$1::uuid',uuid.parse(q.params.section_id));if(!n)throw new HttpError(404,'Section not found');s.status(204).end();}));
const reorder=async(table,items,parentCol,parentId)=>{await prisma.$transaction(items.map((x)=>prisma.$executeRawUnsafe(`UPDATE ${table} SET order_index=$1 WHERE id=$2::uuid AND ${parentCol}=$3::uuid`,x.order_index,uuid.parse(x.id),parentId)));};
courseBuilderRouter.patch('/sections/:section_id/lessons/reorder',...admin,requireManagedCourse('section','section_id'),asyncHandler(async(q,s)=>{const id=uuid.parse(q.params.section_id),items=z.object({items:z.array(z.object({id:z.string().uuid(),order_index:z.number().int()}))}).parse(q.body).items;await reorder('lessons',items,'section_id',id);s.status(204).end();}));
courseBuilderRouter.patch('/lessons/:lesson_id',...admin,requireManagedCourse('lesson','lesson_id'),asyncHandler(async(q,s)=>{const out=await patchRow('lessons',uuid.parse(q.params.lesson_id),lesson.partial().parse(q.body),'Lesson not found');out.content_blocks=await prisma.$queryRawUnsafe('SELECT * FROM content_blocks WHERE lesson_id=$1::uuid ORDER BY order_index',String(out.id));out.assessments=[];s.json(out);}));
courseBuilderRouter.delete('/lessons/:lesson_id',...admin,requireManagedCourse('lesson','lesson_id'),asyncHandler(async(q,s)=>{const n=await prisma.$executeRawUnsafe('DELETE FROM lessons WHERE id=$1::uuid',uuid.parse(q.params.lesson_id));if(!n)throw new HttpError(404,'Lesson not found');s.status(204).end();}));
courseBuilderRouter.post('/:course_id/sections',...admin,requireManagedCourse('course','course_id'),asyncHandler(async(q,s)=>{const id=uuid.parse(q.params.course_id),b=section.parse(q.body);await one('SELECT id FROM courses WHERE id=$1::uuid',id);const out=await insert('course_sections','course_id',id,b,Object.keys(section.shape));out.lessons=[];out.sub_sections=[];s.status(201).json(out);}));
courseBuilderRouter.patch('/:course_id/sections/reorder',...admin,requireManagedCourse('course','course_id'),asyncHandler(async(q,s)=>{const id=uuid.parse(q.params.course_id),items=z.object({items:z.array(z.object({id:z.string().uuid(),order_index:z.number().int()}))}).parse(q.body).items;await reorder('course_sections',items,'course_id',id);s.status(204).end();}));
