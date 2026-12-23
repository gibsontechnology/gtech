import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { optionalUser, requireAdmin, requirePermissions, requireUser } from '../auth/middleware.js';
import { enqueue } from '../jobs/runner.js';
import { asyncHandler, HttpError } from '../lib/http-error.js';
import { prisma } from '../lib/prisma.js';
import { ingestDocument } from '../services/ingestion.js';
import { runChatbot, runClassroom } from '../services/rag.js';
import { mediaPath, remove, store } from '../services/storage.js';
import { requireManagedCourse } from '../services/course-access.js';
import { limit10 } from '../middleware/security.js';

export const aiRouter=Router();
const upload=multer({storage:multer.memoryStorage(),limits:{fileSize:50*1024*1024,files:1}}),uuid=z.string().uuid();
const docFields=['id','title','description','file_url','file_name','file_size','scope','course_id','status','chunk_count','is_active','created_at'];
const docOut=(x)=>Object.fromEntries(docFields.map((k)=>[k,x[k]]));
async function session(key, type, userId = null, courseId = null) {
  if (key) {
    const [existing] = await prisma.$queryRawUnsafe(
      `UPDATE chat_sessions SET updated_at=NOW() WHERE session_key=$1 AND agent_type::text=$2
       AND user_id IS NOT DISTINCT FROM $3::uuid AND course_id IS NOT DISTINCT FROM $4::uuid RETURNING *`,
      key, type, userId, courseId,
    );
    if (existing) return existing;
  }
  const [created] = await prisma.$queryRawUnsafe(
    `INSERT INTO chat_sessions(id,session_key,agent_type,course_id,user_id,created_at,updated_at)
     VALUES($1::uuid,$2,$3,$4::uuid,$5::uuid,NOW(),NOW()) RETURNING *`,
    randomUUID(), randomUUID(), type, courseId, userId,
  );
  return created;
}
const history=async(id)=>prisma.$queryRawUnsafe('SELECT id,role,content,sources,created_at FROM chat_messages WHERE session_id=$1::uuid ORDER BY created_at',String(id));
const persist=async(sess,message,reply,sources)=>prisma.$transaction([prisma.$executeRawUnsafe('INSERT INTO chat_messages(id,session_id,role,content,created_at) VALUES($1::uuid,$2::uuid,\'user\',$3,NOW())',randomUUID(),String(sess.id),message),prisma.$executeRawUnsafe('INSERT INTO chat_messages(id,session_id,role,content,sources,created_at) VALUES($1::uuid,$2::uuid,\'assistant\',$3,$4::jsonb,NOW())',randomUUID(),String(sess.id),reply,JSON.stringify(sources))]);
const classroomAccess=async(courseId,user)=>{const rows=await prisma.$queryRawUnsafe("SELECT c.id,c.title,c.is_published,c.tutor_enabled,EXISTS(SELECT 1 FROM enrollments e WHERE e.course_id=c.id AND e.user_id=$2::uuid AND e.status='active' AND gtech_has_learning_access(e.user_id,e.course_id,e.subscription_only)) enrolled FROM courses c WHERE c.id=$1::uuid",courseId,String(user.id));if(!rows.length)throw new HttpError(404,'Course not found');const course=rows[0];if(!['admin','superadmin'].includes(user.role)&&(!course.enrolled||!course.is_published))throw new HttpError(403,'Active course enrollment required');return course;};
aiRouter.post('/ai/chat',optionalUser,asyncHandler(async(q,s)=>{const b=z.object({message:z.string(),session_key:z.string().nullable().optional()}).parse(q.body),sess=await session(b.session_key,'chatbot',q.user?String(q.user.id):null),h=await history(sess.id);let result;try{result=await runChatbot(b.message,h.map((x)=>({role:x.role,content:x.content})));}catch(error){throw new HttpError(503,error.message);}await persist(sess,b.message,result[0],result[1]);s.json({reply:result[0],session_key:sess.session_key,sources:result[1]});}));
aiRouter.post('/ai/classroom/:courseId', requireUser, limit10, asyncHandler(async (q,s) => {
  const courseId = uuid.parse(q.params.courseId);
  const course = await classroomAccess(courseId, q.user);
  if (!course.tutor_enabled) throw new HttpError(403, 'The tutor is disabled for this course.');
  const body = z.object({ message: z.string().trim().min(1).max(3000), session_key: uuid.nullable().optional() }).parse(q.body);
  const current = await session(body.session_key, 'classroom', String(q.user.id), courseId);
  let result;
  try { result = await runClassroom(body.message, await history(current.id), courseId); }
  catch { throw new HttpError(503, 'The course tutor is temporarily unavailable.'); }
  await persist(current, body.message, result[0], result[1]);
  s.set('Cache-Control', 'private, no-store').json({ reply: result[0], session_key: current.session_key, sources: result[1] });
}));

aiRouter.put('/courses/:courseId/ai/settings', ...requirePermissions('manage_courses', 'manage_own_courses'), limit10,
  requireManagedCourse('course','courseId'), asyncHandler(async (q,s) => {
    const id = uuid.parse(q.params.courseId);
    const { tutor_enabled } = z.object({ tutor_enabled: z.boolean() }).parse(q.body);
    await prisma.$executeRawUnsafe('UPDATE courses SET tutor_enabled=$2,updated_at=NOW() WHERE id=$1::uuid', id, tutor_enabled);
    s.json({ tutor_enabled });
  }));

aiRouter.get('/ai/sessions/:key/history', optionalUser, limit10, asyncHandler(async (q,s) => {
  const [current] = await prisma.$queryRawUnsafe(
    'SELECT * FROM chat_sessions WHERE session_key=$1 AND user_id IS NOT DISTINCT FROM $2::uuid',
    uuid.parse(q.params.key), q.user ? String(q.user.id) : null,
  );
  if (!current) throw new HttpError(404, 'Session not found');
  if (current.agent_type === 'classroom') {
    if (!q.user) throw new HttpError(404, 'Session not found');
    await classroomAccess(String(current.course_id), q.user);
  }
  s.set('Cache-Control', 'private, no-store').json({
    session_key: current.session_key, agent_type: current.agent_type, messages: await history(current.id),
  });
}));
aiRouter.get('/admin/ai/documents',...requireAdmin,asyncHandler(async(q,s)=>{const scope=q.query.scope?String(q.query.scope):null,course=q.query.course_id?uuid.parse(q.query.course_id):null;s.json((await prisma.$queryRawUnsafe('SELECT * FROM ai_documents WHERE ($1::text IS NULL OR scope::text=$1) AND ($2::uuid IS NULL OR course_id=$2::uuid) ORDER BY created_at DESC',scope,course)).map(docOut));}));
async function saveDocument(q,{courseId=null,limit=true}={}){z.object({title:z.string().min(1),description:z.string().optional(),scope:z.string().optional(),course_id:z.string().optional()}).parse(q.body);if(!q.file?.originalname?.toLowerCase().endsWith('.pdf')||q.file.buffer.subarray(0,5).toString()!=='%PDF-')throw new HttpError(400,'Only PDF files are supported.');if(limit&&q.file.size>50*1024*1024)throw new HttpError(400,'File exceeds 50 MB limit.');const id=randomUUID(),filename=`${randomUUID()}.pdf`,localPath=await store('ai-docs',filename,q.file.buffer),url=`/media/ai-docs/${filename}`,scope=courseId?'course':(q.body.scope==='course'?'course':'chatbot'),parsedCourse=courseId||(q.body.course_id?uuid.parse(q.body.course_id):null);try{const rows=await prisma.$queryRawUnsafe("INSERT INTO ai_documents(id,title,description,file_url,file_name,file_size,scope,course_id,uploaded_by_id,status,chunk_count,is_active,created_at,updated_at) VALUES($1::uuid,$2,$3,$4,$5,$6,$7,$8::uuid,$9::uuid,'processing',0,TRUE,NOW(),NOW()) RETURNING *",id,String(q.body.title),q.body.description||null,url,q.file.originalname,q.file.size,scope,parsedCourse,String(q.user.id));enqueue('ingest_ai_document',()=>ingestDocument(id,q.file.buffer));return docOut(rows[0]);}catch(error){await remove(localPath);throw error;}}

aiRouter.get('/courses/:courseId/ai/documents/:id/file', requireUser, limit10, asyncHandler(async (q,s) => {
  const courseId = uuid.parse(q.params.courseId);
  await classroomAccess(courseId, q.user);
  const [document] = await prisma.$queryRawUnsafe(
    `SELECT file_url,file_name FROM ai_documents WHERE id=$1::uuid AND course_id=$2::uuid
     AND scope='course' AND is_active`, uuid.parse(q.params.id), courseId,
  );
  const stored = /^\/media\/ai-docs\/([\w-]+\.pdf)$/.exec(document?.file_url ?? '');
  if (!stored) throw new HttpError(404, 'Document not found');
  s.set('Cache-Control', 'private, no-store').download(mediaPath('ai-docs',stored[1]), document.file_name);
}));
aiRouter.post('/admin/ai/documents',...requireAdmin,upload.single('file'),asyncHandler(async(q,s)=>s.status(201).json(await saveDocument(q))));
aiRouter.delete('/admin/ai/documents/:id',...requireAdmin,asyncHandler(async(q,s)=>{const n=await prisma.$executeRawUnsafe('DELETE FROM ai_documents WHERE id=$1::uuid',uuid.parse(q.params.id));if(!n)throw new HttpError(404,'Document not found');s.status(204).end();}));
aiRouter.get('/courses/:courseId/ai/documents',requireUser,asyncHandler(async(q,s)=>{const courseId=uuid.parse(q.params.courseId);await classroomAccess(courseId,q.user);s.json((await prisma.$queryRawUnsafe("SELECT * FROM ai_documents WHERE course_id=$1::uuid AND scope='course' AND is_active=TRUE ORDER BY created_at DESC",courseId)).map(docOut));}));
aiRouter.post('/courses/:courseId/ai/documents',...requireAdmin,upload.single('file'),asyncHandler(async(q,s)=>{const courseId=uuid.parse(q.params.courseId);if(!(await prisma.$queryRawUnsafe('SELECT 1 FROM courses WHERE id=$1::uuid',courseId)).length)throw new HttpError(404,'Course not found');s.status(201).json(await saveDocument(q,{courseId,limit:false}));}));
aiRouter.delete('/courses/:courseId/ai/documents/:id',...requireAdmin,asyncHandler(async(q,s)=>{const n=await prisma.$executeRawUnsafe('DELETE FROM ai_documents WHERE id=$1::uuid AND course_id=$2::uuid',uuid.parse(q.params.id),uuid.parse(q.params.courseId));if(!n)throw new HttpError(404,'Document not found');s.status(204).end();}));
