import { Router } from 'express';
import { z } from 'zod';
import { requirePermissions, requireUser } from '../../auth/middleware.js';
import { asyncHandler } from '../../lib/http-error.js';
import { limit10 } from '../../middleware/security.js';
import { buyCourseBundle, listCourseBundles, saveCourseBundle } from '../../services/course-bundles.js';
import { beginCourseSubscription,courseBillingPortal,myCourseSubscriptions } from '../../services/course-subscriptions.js';
import { uuid } from './common.js';

export const courseBundlesRouter=Router();
const staff=[...requirePermissions('manage_courses'),limit10];
const bundle=z.object({
  title:z.string().trim().min(1).max(160),description:z.string().trim().max(5000),
  price_cents:z.number().int().min(0).max(10000000).refine(price=>price===0 || price>=50),
  course_ids:z.array(uuid).min(2).max(30).refine(ids=>new Set(ids).size===ids.length),
  published:z.boolean(),
  recurring_monthly:z.boolean().default(false),
}).refine(value=>!value.recurring_monthly||value.price_cents>=50,'A subscription requires a paid monthly price.');
courseBundlesRouter.get('/bundles',limit10,asyncHandler(async(_q,s)=>s.json(await listCourseBundles())));
courseBundlesRouter.get('/admin/bundles',...staff,asyncHandler(async(_q,s)=>s.json(await listCourseBundles(true))));
courseBundlesRouter.post('/admin/bundles',...staff,asyncHandler(async(q,s)=>{
  s.status(201).json(await saveCourseBundle(bundle.parse(q.body)));
}));
courseBundlesRouter.put('/admin/bundles/:id',...staff,asyncHandler(async(q,s)=>{
  s.json(await saveCourseBundle(bundle.parse(q.body),uuid.parse(q.params.id)));
}));
courseBundlesRouter.post('/bundles/:id/checkout',requireUser,limit10,asyncHandler(async(q,s)=>{
  s.set('Cache-Control','private, no-store').json(await buyCourseBundle(uuid.parse(q.params.id),String(q.user.id)));
}));
courseBundlesRouter.post('/bundles/:id/subscribe',requireUser,limit10,asyncHandler(async(q,s)=>{
  s.set('Cache-Control','private, no-store').json(await beginCourseSubscription(uuid.parse(q.params.id),String(q.user.id)));
}));
courseBundlesRouter.get('/my/subscriptions',requireUser,limit10,asyncHandler(async(q,s)=>{
  s.set('Cache-Control','private, no-store').json(await myCourseSubscriptions(String(q.user.id)));
}));
courseBundlesRouter.post('/my/subscriptions/:id/portal',requireUser,limit10,asyncHandler(async(q,s)=>{
  s.set('Cache-Control','private, no-store').json(await courseBillingPortal(String(q.user.id),uuid.parse(q.params.id)));
}));
