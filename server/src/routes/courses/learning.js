import { Router } from 'express';
import { z } from 'zod';
import { requirePermissions, requireUser } from '../../auth/middleware.js';
import { requireManagedCourse } from '../../services/course-access.js';
import { listCourseCertificates, revokeCertificate, verifyCertificate } from '../../services/certificates.js';
import { certificateQr, renderCertificatePdf } from '../../services/certificate-pdf.js';
import { badgeIssuer,badgePublicKey,badgeSigningAvailable,badgeStatusList,downloadBadge } from '../../services/course-badges.js';
import { readLearnerLessonAccessibility } from '../../services/lesson-accessibility.js';
import { publishedLessonContent } from '../../services/lesson-publication.js';
import { courseOfflineNotes, setOfflineNotes } from '../../services/course-offline.js';
import { createOfflineMedia } from '../../services/course-offline-media.js';
import { limit10 } from '../../middleware/security.js';
import { learnerQuestionOut, submitQuiz } from '../../services/quiz-grading.js';
import { answerTimedQuiz, startTimedQuiz } from '../../services/timed-quizzes.js';
import { getLearningRecommendations } from '../../services/learning-insights.js';
import { recordLessonProgress } from '../../services/lesson-progress.js';
import { rateLimit } from 'express-rate-limit';
import { asyncHandler, HttpError } from '../../lib/http-error.js';
import { prisma } from '../../lib/prisma.js';
import { createStripeIntent,retrieveStripeIntent } from '../../services/payments.js';
import { claimCoupon, completeComplimentaryCoursePurchase, confirmCoursePayment, validateCourseCoupon } from '../../services/course-coupons.js';
import { courseListOut,courseOne,newid,uuid } from './common.js';

export const courseLearningRouter=Router();
const uid=(q)=>String(q.user.id);
const findEnrollment=async(course,user)=>{const rows=await prisma.$queryRawUnsafe(
  'SELECT *,gtech_has_learning_access(user_id,course_id,subscription_only) learning_access FROM enrollments WHERE course_id=$1::uuid AND user_id=$2::uuid',
  course,user);return rows[0];};
const assertEnrollmentEligibility=async(course,user)=>{if(['admin','superadmin'].includes(user.role))return;if(course.is_private){const grant=await prisma.$queryRawUnsafe('SELECT 1 FROM course_access_grants WHERE user_id=$1::uuid AND course_id=$2::uuid',String(user.id),String(course.id));if(!grant.length)throw new HttpError(403,'A valid course access code is required');}const missing=await prisma.$queryRawUnsafe("SELECT c.title FROM course_prerequisites cp JOIN courses c ON c.id=cp.prerequisite_course_id WHERE cp.course_id=$1::uuid AND NOT EXISTS(SELECT 1 FROM enrollments e WHERE e.course_id=cp.prerequisite_course_id AND e.user_id=$2::uuid AND e.status='completed')",String(course.id),String(user.id));if(missing.length)throw new HttpError(403,`Complete prerequisite course: ${missing[0].title}`);};
const enrollmentOut=({withdrawn_by: _actor, withdrawal_reason: _reason, ...e},c)=>({...e,progress_percent:Number(e.progress_percent),course:courseListOut(c)});
export { learnerQuestionOut };
courseLearningRouter.get('/my/recommendations', requireUser, limit10, asyncHandler(async (q, s) => {
  s.set('Cache-Control', 'private, no-store').json(await getLearningRecommendations(uid(q)));
}));
courseLearningRouter.get('/:course_id/offline-notes', requireUser, limit10, asyncHandler(async (q,s) => {
  const id = uuid.parse(q.params.course_id);
  const notes = await courseOfflineNotes(id, uid(q));
  s.set('Cache-Control','private, no-store').attachment(`course-${id}-notes.txt`).type('text/plain').send(notes);
}));
courseLearningRouter.get('/:course_id/offline-media',requireUser,limit10,asyncHandler(async(q,s)=>{
  const id=uuid.parse(q.params.course_id);
  const zip=await createOfflineMedia(id,uid(q));
  s.set('Cache-Control','private, no-store').attachment(`course-${id}-study-pack.zip`).type('zip');
  zip.outputStream.on('error',error=>s.destroy(error));
  zip.outputStream.pipe(s);
  zip.end();
}));
courseLearningRouter.put('/admin/:course_id/offline-notes', ...requirePermissions('manage_courses','manage_own_courses'), limit10,
  requireManagedCourse('course','course_id'), asyncHandler(async (q,s) => {
    const { enabled } = z.object({ enabled: z.boolean() }).parse(q.body);
    await setOfflineNotes(uuid.parse(q.params.course_id), enabled);
    s.json({ enabled });
  }));
courseLearningRouter.get('/:course_id/lessons/:lesson_id/accessibility', requireUser, limit10, asyncHandler(async (q,s) => {
  const rows = await readLearnerLessonAccessibility(uuid.parse(q.params.course_id), uuid.parse(q.params.lesson_id), uid(q));
  s.set('Cache-Control','private, no-store').json(rows);
}));
const option = z.number().int().nonnegative();
const quizAnswer = z.union([option, z.array(option).max(100), z.null()]);
const timedQuizLimiter = rateLimit({
  windowMs: 60_000, limit: 120, keyGenerator: uid,
  standardHeaders: true, legacyHeaders: false,
  message: { detail: 'Too many quiz requests. Please try again shortly.' },
});
courseLearningRouter.get('/my/enrollments',requireUser,asyncHandler(async(q,s)=>{const rows=await prisma.$queryRawUnsafe('SELECT e.*,row_to_json(c) course FROM enrollments e JOIN courses c ON c.id=e.course_id WHERE e.user_id=$1::uuid AND gtech_has_learning_access(e.user_id,e.course_id,e.subscription_only) ORDER BY e.enrolled_at DESC',uid(q));s.json(rows.map((x)=>enrollmentOut({...x,course:undefined},x.course)));}));
courseLearningRouter.get('/my/certificates',requireUser,asyncHandler(async(q,s)=>{const rows=await prisma.$queryRawUnsafe('SELECT ct.*,row_to_json(c) course FROM certificates ct JOIN courses c ON c.id=ct.course_id WHERE ct.user_id=$1::uuid ORDER BY ct.issued_at DESC',uid(q));s.json(rows.map((x)=>({...x,course:courseListOut(x.course)})));}));
const certificateNumber = z.string().trim().min(1).max(80).regex(/^[A-Za-z0-9-]+$/);
courseLearningRouter.get('/certificates/:cert_number', limit10, asyncHandler(async (q,s) => {
  const record=await verifyCertificate(certificateNumber.parse(q.params.cert_number));
  s.set('Cache-Control','no-store').json({...record,badge_download:record.valid && badgeSigningAvailable()});
}));
courseLearningRouter.get('/credentials/issuer',limit10,(_q,s)=>s.json(badgeIssuer()));
courseLearningRouter.get('/credentials/key',limit10,asyncHandler(async(_q,s)=>s.json(badgePublicKey())));
courseLearningRouter.get('/credentials/status/:page',limit10,asyncHandler(async(q,s)=>{
  const page=z.coerce.number().int().min(0).max(100000).parse(q.params.page);
  s.set('Cache-Control','public,max-age=60').type('application/vc+jwt').send(await badgeStatusList(page));
}));
courseLearningRouter.get('/certificates/:cert_number/badge',requireUser,limit10,asyncHandler(async(q,s)=>{
  const number=certificateNumber.parse(q.params.cert_number);
  const badge=await downloadBadge(number,uid(q));
  s.set('Cache-Control','private, no-store').attachment(`${number}.jwt`).type('text/plain').send(badge);
}));
async function activeCertificate(number) {
  const record = await verifyCertificate(number);
  if (!record.valid) throw new HttpError(410,'This course certificate was revoked.');
  return record;
}
courseLearningRouter.get('/certificates/:cert_number/qr',limit10,asyncHandler(async(q,s) => {
  const number = certificateNumber.parse(q.params.cert_number);
  await activeCertificate(number);
  s.set('Cache-Control','no-store').type('png').send(await certificateQr(number));
}));
courseLearningRouter.get('/certificates/:cert_number/pdf',limit10,asyncHandler(async(q,s) => {
  const number = certificateNumber.parse(q.params.cert_number);
  const pdf = await renderCertificatePdf(await activeCertificate(number));
  s.set('Cache-Control','no-store').set('X-Certificate-Signed',String(pdf.signed))
    .attachment(`${number}.pdf`).type('pdf').send(pdf.bytes);
}));
const certificateStaff = [...requirePermissions('manage_courses','manage_own_courses'), limit10, requireManagedCourse('course','course_id')];
courseLearningRouter.get('/admin/:course_id/certificates', ...certificateStaff, asyncHandler(async (q,s) => {
  s.set('Cache-Control','private, no-store').json(await listCourseCertificates(uuid.parse(q.params.course_id)));
}));
courseLearningRouter.post('/admin/:course_id/certificates/:cert_number/revoke', ...certificateStaff, asyncHandler(async (q,s) => {
  const { reason } = z.object({ reason: z.string().trim().min(3).max(500) }).parse(q.body);
  s.set('Cache-Control','private, no-store').json(await revokeCertificate(
    uuid.parse(q.params.course_id), certificateNumber.parse(q.params.cert_number), uid(q), reason,
  ));
}));
courseLearningRouter.post('/assessments/:assessment_id/submit', requireUser, limit10, asyncHandler(async (q, s) => {
  const { answers } = z.object({ answers: z.array(quizAnswer).max(1000) }).parse(q.body);
  s.json(await submitQuiz(uuid.parse(q.params.assessment_id), uid(q), answers));
}));
courseLearningRouter.post('/assessments/:assessment_id/timed-session', requireUser, timedQuizLimiter, asyncHandler(async (q, s) => {
  const { previous_session_id } = z.object({ previous_session_id: uuid.optional() }).parse(q.body);
  s.json(await startTimedQuiz(uuid.parse(q.params.assessment_id), uid(q), previous_session_id));
}));
courseLearningRouter.post('/assessments/:assessment_id/timed-session/:session_id/answer', requireUser, timedQuizLimiter, asyncHandler(async (q, s) => {
  const { question_index, answer } = z.object({ question_index: option, answer: quizAnswer }).parse(q.body);
  s.json(await answerTimedQuiz(uuid.parse(q.params.assessment_id), uid(q), uuid.parse(q.params.session_id), {
    questionIndex: question_index, answer,
  }));
}));
courseLearningRouter.post('/:course_id/enroll',requireUser,asyncHandler(async(q,s)=>{const id=uuid.parse(q.params.course_id),c=await courseOne(id,true),user=uid(q);await assertEnrollmentEligibility(c,q.user);const existing=await findEnrollment(id,user);if(existing?.status==='dropped')throw new HttpError(403,'This enrollment was withdrawn. Contact the course team.');if(existing&&!existing.subscription_only)throw new HttpError(409,'Already enrolled');if(!c.is_free&&!['admin','superadmin'].includes(q.user.role)){const p=await prisma.$queryRawUnsafe("SELECT 1 FROM course_payments WHERE user_id=$1::uuid AND course_id=$2::uuid AND status='paid'",user,id);if(!p.length)throw new HttpError(402,'Payment required. Use /payment-intent to start checkout.');}if(existing?.subscription_only){const [converted]=await prisma.$queryRawUnsafe('UPDATE enrollments SET subscription_only=false WHERE id=$1::uuid RETURNING *',String(existing.id));return s.status(201).json(enrollmentOut(converted,c));}const [e]=await prisma.$queryRawUnsafe("INSERT INTO enrollments(id,user_id,course_id,status,progress_percent,enrolled_at) VALUES($1::uuid,$2::uuid,$3::uuid,'active',0,NOW()) RETURNING *",newid(),user,id);s.status(201).json(enrollmentOut(e,c));}));
courseLearningRouter.post('/:course_id/payment-intent',requireUser,asyncHandler(async(q,s)=>{const id=uuid.parse(q.params.course_id),c=await courseOne(id,true),user=uid(q);await assertEnrollmentEligibility(c,q.user);if((await findEnrollment(id,user))?.status==='dropped')throw new HttpError(403,'This enrollment was withdrawn. Contact the course team.');if(c.is_free)throw new HttpError(400,'This course is free — use /enroll directly.');const paid=await prisma.$queryRawUnsafe("SELECT 1 FROM course_payments WHERE user_id=$1::uuid AND course_id=$2::uuid AND status='paid'",user,id);if(paid.length)throw new HttpError(400,'You have already purchased this course.');let amount=Number(c.price),coupon=null,discount=0;if(q.query.coupon_code){const validated=await validateCourseCoupon({code:String(q.query.coupon_code),courseId:id,userId:user,price:c.price});amount=validated.finalPrice;coupon=validated.coupon;discount=validated.discount;}if(amount===0&&coupon){const enrollment=await completeComplimentaryCoursePurchase({couponId:String(coupon.id),userId:user,courseId:id,discount});return s.status(201).json({free_checkout:true,enrollment:enrollmentOut(enrollment,c),amount:'0',course_id:id,coupon_code:coupon.code,discount_applied:discount});}if(amount<0.5)throw new HttpError(400,'The discounted total is below the minimum online payment amount');const pi=await createStripeIntent(amount,{course_id:id,user_id:user,type:'course_purchase',...(coupon?{coupon_id:String(coupon.id)}:{})});await prisma.$transaction(async(tx)=>{await tx.$executeRawUnsafe("INSERT INTO course_payments(id,user_id,course_id,payment_intent_id,amount,status,coupon_id,discount_applied,created_at) VALUES($1::uuid,$2::uuid,$3::uuid,$4,$5,'pending',$6::uuid,$7,NOW())",newid(),user,id,pi.payment_intent_id,amount,coupon?String(coupon.id):null,discount);if(coupon)await claimCoupon({couponId:String(coupon.id),userId:user,courseId:id,paymentIntentId:pi.payment_intent_id,discount,db:tx});});s.status(201).json({...pi,amount:String(amount),course_id:id,coupon_code:coupon?.code??null,discount_applied:discount});}));
courseLearningRouter.post('/:course_id/confirm-payment',requireUser,asyncHandler(async(q,s)=>{const id=uuid.parse(q.params.course_id),user=uid(q),pid=z.object({payment_intent_id:z.string()}).parse(q.body).payment_intent_id,pi=await retrieveStripeIntent(pid);const result=await confirmCoursePayment(pi,{userId:user,courseId:id});if(result.status==='unpaid')throw new HttpError(402,'Payment has not been confirmed.');if(result.status==='not_found')throw new HttpError(404,'Payment record not found.');if(result.status==='mismatch')throw new HttpError(409,'This payment could not be verified. Contact support and we will sort it out.');s.status(201).json(enrollmentOut(result.enrollment,await courseOne(id)));}));
courseLearningRouter.get('/:course_id/lessons/:lesson_id',requireUser,asyncHandler(async(q,s)=>{const cid=uuid.parse(q.params.course_id),lid=uuid.parse(q.params.lesson_id),[l]=await prisma.$queryRawUnsafe('SELECT l.*,c.is_published,EXISTS(SELECT 1 FROM lesson_lti_tools t WHERE t.lesson_id=l.id) has_lti_tool,EXISTS(SELECT 1 FROM lesson_cmi5_units u WHERE u.lesson_id=l.id) has_cmi5_unit FROM lessons l JOIN course_sections cs ON cs.id=l.section_id JOIN courses c ON c.id=cs.course_id WHERE l.id=$1::uuid AND cs.course_id=$2::uuid',lid,cid);if(!l)throw new HttpError(404,'Lesson not found');if(!l.is_preview&&!l.is_published)throw new HttpError(403,'Course is not published');const e=await findEnrollment(cid,uid(q));if(!l.is_preview&&(!e||!e.learning_access||!['active','completed'].includes(e.status)))throw new HttpError(403,'Enroll in this course to access this lesson');if(e&&l.available_after_days&&Date.now()<new Date(e.enrolled_at).getTime()+l.available_after_days*86400000)throw new HttpError(403,`This lesson unlocks ${l.available_after_days} day(s) after enrollment`);if(e?.learning_access&&['active','completed'].includes(e.status))await prisma.$executeRawUnsafe('UPDATE enrollments SET last_accessed_lesson_id=$1::uuid WHERE id=$2::uuid',lid,String(e.id));const published=await publishedLessonContent(lid);if(published)Object.assign(l,published);else l.content_blocks=await prisma.$queryRawUnsafe('SELECT * FROM content_blocks WHERE lesson_id=$1::uuid ORDER BY order_index',lid);l.assessments=await prisma.$queryRawUnsafe('SELECT * FROM assessments WHERE lesson_id=$1::uuid ORDER BY order_index',lid);for(const a of l.assessments)a.questions=a.assessment_type==='quiz'&&(a.time_limit_minutes||a.time_per_question_seconds||a.question_pool_size)?[]:(await prisma.$queryRawUnsafe('SELECT * FROM quiz_questions WHERE assessment_id=$1::uuid ORDER BY order_index,id',String(a.id))).map(learnerQuestionOut);l.has_lti_tool=Boolean(l.has_lti_tool&&e?.learning_access&&['active','completed'].includes(e.status));l.has_cmi5_unit=Boolean(l.has_cmi5_unit&&e?.learning_access&&['active','completed'].includes(e.status));delete l.is_published;s.set('Cache-Control','private, no-store').json(l);}));
const lessonProgressBody = z.object({
  is_completed: z.boolean().default(false),
  watch_position_seconds: z.number().int().nonnegative().default(0),
});

courseLearningRouter.post('/:course_id/lessons/:lesson_id/progress', requireUser, asyncHandler(async (q, s) => {
  const courseId = uuid.parse(q.params.course_id);
  const lessonId = uuid.parse(q.params.lesson_id);
  const progress = lessonProgressBody.parse(q.body);
  s.json(await recordLessonProgress({ courseId, lessonId, user: q.user, progress }));
}));
courseLearningRouter.get('/:course_id/progress',requireUser,asyncHandler(async(q,s)=>{const e=await findEnrollment(uuid.parse(q.params.course_id),uid(q));if(!e)throw new HttpError(403,'Not enrolled');s.json(await prisma.$queryRawUnsafe('SELECT lesson_id,is_completed,watch_position_seconds,completed_at FROM lesson_progress WHERE enrollment_id=$1::uuid',String(e.id)));}));
