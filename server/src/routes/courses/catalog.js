import { Router } from 'express';
import { limit10 } from '../../middleware/security.js';
import { withdrawEnrollment } from '../../services/enrollment-withdrawals.js';
import { hash } from 'bcryptjs';
import { z } from 'zod';
import { requirePermissions } from '../../auth/middleware.js';
import { asyncHandler, HttpError } from '../../lib/http-error.js';
import { prisma } from '../../lib/prisma.js';
import { courseDetail,courseListOut,courseOne,newid,patchRow,uuid } from './common.js';
import { managedCourseIds, requireManagedCourse } from '../../services/course-access.js';

export const courseCatalogRouter=Router();
const courseAdmin=requirePermissions('manage_courses','manage_own_courses');
const schema=z.object({title:z.string(),slug:z.string(),description:z.string(),short_description:z.string().nullable().optional(),thumbnail_url:z.string().nullable().optional(),level:z.enum(['beginner','intermediate','advanced']).default('beginner'),price:z.coerce.number().nonnegative().default(0),is_free:z.boolean().default(true),is_published:z.boolean().optional(),is_private:z.boolean().default(false),access_code:z.string().min(4).max(100).optional(),prerequisite_course_ids:z.array(uuid).optional(),estimated_hours:z.number().nullable().optional(),tags:z.string().nullable().optional(),instructor_name:z.string().nullable().optional()});
const listSql=`SELECT c.*,COUNT(DISTINCT e.id)::int enrollment_count,COALESCE(AVG(r.rating),0) avg_rating,COUNT(DISTINCT r.id)::int rating_count FROM courses c LEFT JOIN enrollments e ON e.course_id=c.id LEFT JOIN course_ratings r ON r.course_id=c.id`;
courseCatalogRouter.get('/',asyncHandler(async(q,s)=>{const skip=Math.max(0,Number(q.query.skip)||0),limit=Math.min(100,Math.max(1,Number(q.query.limit)||20));const rows=await prisma.$queryRawUnsafe(`${listSql} WHERE c.is_published=TRUE GROUP BY c.id ORDER BY c.created_at DESC OFFSET $1 LIMIT $2`,skip,limit);s.json(rows.map(courseListOut));}));
courseCatalogRouter.post('/',...courseAdmin,asyncHandler(async(q,s)=>{const b=schema.parse(q.body),id=newid();if(b.is_private&&!b.access_code)throw new HttpError(422,'Private courses require an access code');const accessHash=b.access_code?await hash(b.access_code,12):null;const rows=await prisma.$queryRawUnsafe('INSERT INTO courses(id,title,slug,description,short_description,thumbnail_url,level,price,is_free,is_published,is_private,access_code_hash,estimated_hours,tags,instructor_name,created_at,updated_at) VALUES($1::uuid,$2,$3,$4,$5,$6,$7,$8,$9,FALSE,$10,$11,$12,$13,$14,NOW(),NOW()) RETURNING *',id,b.title,b.slug,b.description,b.short_description??null,b.thumbnail_url??null,b.level,b.price,b.is_free,b.is_private,accessHash,b.estimated_hours??null,b.tags??null,b.instructor_name??null);for(const prerequisiteId of b.prerequisite_course_ids??[])await prisma.$executeRawUnsafe('INSERT INTO course_prerequisites(id,course_id,prerequisite_course_id,created_at) VALUES($1::uuid,$2::uuid,$3::uuid,NOW()) ON CONFLICT(course_id,prerequisite_course_id) DO NOTHING',newid(),id,prerequisiteId);if(!['admin','superadmin'].includes(q.user.role))await prisma.$executeRawUnsafe('INSERT INTO course_instructors(id,user_id,course_id,created_at) VALUES($1::uuid,$2::uuid,$3::uuid,NOW()) ON CONFLICT(user_id,course_id) DO NOTHING',newid(),String(q.user.id),id);s.status(201).json(courseListOut(rows[0]));}));
courseCatalogRouter.get('/admin/all',...courseAdmin,asyncHandler(async(q,s)=>{const ids=await managedCourseIds(q.user),rows=ids===null?await prisma.$queryRawUnsafe(`${listSql} GROUP BY c.id ORDER BY c.created_at DESC`):ids.length?await prisma.$queryRawUnsafe(`${listSql} WHERE c.id=ANY($1::uuid[]) GROUP BY c.id ORDER BY c.created_at DESC`,ids):[];s.json(rows.map(courseListOut));}));
courseCatalogRouter.get('/admin/:course_id',...courseAdmin,requireManagedCourse('course','course_id'),asyncHandler(async(q,s)=>s.json(await courseDetail(uuid.parse(q.params.course_id)))));
courseCatalogRouter.get('/admin/:course_id/enrollments',...courseAdmin,requireManagedCourse('course','course_id'),asyncHandler(async(q,s)=>{await courseOne(uuid.parse(q.params.course_id));const rows=await prisma.$queryRawUnsafe("SELECT e.*,u.email user_email,COALESCE(u.full_name,'') user_name FROM enrollments e JOIN users u ON u.id=e.user_id WHERE e.course_id=$1::uuid ORDER BY e.enrolled_at DESC",q.params.course_id);s.json(rows);}));
const validateEnrollmentId = asyncHandler(async (q, _s, next) => {
  uuid.parse(q.params.enrollment_id);
  next();
});
const enrollmentStaff = [...courseAdmin, limit10, validateEnrollmentId, requireManagedCourse('enrollment', 'enrollment_id')];

courseCatalogRouter.patch('/admin/enrollments/:enrollment_id/withdraw', ...enrollmentStaff, asyncHandler(async (q, s) => {
  const { reason } = z.object({ reason: z.string().trim().max(500).optional() }).parse(q.body);
  s.json(await withdrawEnrollment(q.params.enrollment_id, String(q.user.id), reason || null));
}));

courseCatalogRouter.delete('/admin/enrollments/:enrollment_id', ...enrollmentStaff, asyncHandler(async (q, s) => {
  await withdrawEnrollment(q.params.enrollment_id, String(q.user.id));
  s.status(204).end();
}));
courseCatalogRouter.patch('/:course_id',...courseAdmin,requireManagedCourse('course','course_id'),asyncHandler(async(q,s)=>{const id=uuid.parse(q.params.course_id),b=schema.partial().parse(q.body),{access_code,prerequisite_course_ids,...data}=b;if(access_code)data.access_code_hash=await hash(access_code,12);const out=await patchRow('courses',id,data,'Course not found');if(prerequisite_course_ids){await prisma.$executeRawUnsafe('DELETE FROM course_prerequisites WHERE course_id=$1::uuid',id);for(const prerequisiteId of prerequisite_course_ids){if(prerequisiteId===id)throw new HttpError(422,'A course cannot require itself');await prisma.$executeRawUnsafe('INSERT INTO course_prerequisites(id,course_id,prerequisite_course_id,created_at) VALUES($1::uuid,$2::uuid,$3::uuid,NOW())',newid(),id,prerequisiteId);}}s.json(courseListOut({...out,prerequisite_course_ids}));}));
courseCatalogRouter.delete('/:course_id',...courseAdmin,requireManagedCourse('course','course_id'),asyncHandler(async(q,s)=>{const n=await prisma.$executeRawUnsafe('DELETE FROM courses WHERE id=$1::uuid',uuid.parse(q.params.course_id));if(!n)throw new HttpError(404,'Course not found');s.status(204).end();}));
courseCatalogRouter.get('/:course_id',asyncHandler(async(q,s)=>s.json(await courseDetail(uuid.parse(q.params.course_id),true))));
