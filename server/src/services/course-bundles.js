import { randomUUID } from 'node:crypto';
import { config } from '../config.js';
import { HttpError } from '../lib/http-error.js';
import { prisma } from '../lib/prisma.js';
import { stripeCheckout } from './payments.js';

export const eligibleBundleCourse = "c.is_published AND COALESCE(c.is_private,false)=false AND NOT EXISTS (SELECT 1 FROM course_prerequisites p WHERE p.course_id=c.id)";
const eligibleCourse=eligibleBundleCourse;

export function listCourseBundles(staff=false) {
  return prisma.$queryRawUnsafe(
    `SELECT b.*,COALESCE(jsonb_agg(jsonb_build_object('id',c.id,'title',c.title)
       ORDER BY bc.position) FILTER(WHERE c.id IS NOT NULL),'[]'::jsonb) courses
     FROM course_bundles b LEFT JOIN course_bundle_courses bc ON bc.bundle_id=b.id LEFT JOIN courses c ON c.id=bc.course_id
     WHERE $1::boolean OR b.published AND EXISTS(SELECT 1 FROM course_bundle_courses line WHERE line.bundle_id=b.id)
       AND NOT EXISTS(SELECT 1 FROM course_bundle_courses line JOIN courses c ON c.id=line.course_id
         WHERE line.bundle_id=b.id AND NOT (${eligibleCourse}))
     GROUP BY b.id ORDER BY b.created_at DESC,b.id LIMIT 100`,staff,
  );
}

export function saveCourseBundle(body,id=randomUUID()) {
  return prisma.$transaction(async tx=>{
    const rows=await tx.$queryRawUnsafe(`SELECT c.id FROM courses c WHERE c.id=ANY($1::uuid[]) AND (${eligibleCourse})`,body.course_ids);
    if(rows.length!==body.course_ids.length) throw new HttpError(422,'Select distinct, published courses without access codes or prerequisites.');
    const [bundle]=await tx.$queryRawUnsafe(
      `INSERT INTO course_bundles(id,title,description,price_cents,currency,published,recurring_monthly)
       VALUES($1::uuid,$2,$3,$4,$5,$6,$7)
       ON CONFLICT(id) DO UPDATE SET title=EXCLUDED.title,description=EXCLUDED.description,price_cents=EXCLUDED.price_cents,
       published=EXCLUDED.published,recurring_monthly=EXCLUDED.recurring_monthly RETURNING *`,
      id,body.title,body.description,body.price_cents,config.PAYMENT_CURRENCY,body.published,body.recurring_monthly,
    );
    await tx.$executeRawUnsafe('DELETE FROM course_bundle_courses WHERE bundle_id=$1::uuid',id);
    await tx.$executeRawUnsafe(
      `INSERT INTO course_bundle_courses(bundle_id,course_id,position)
       SELECT $1::uuid,id,position::int FROM unnest($2::uuid[]) WITH ORDINALITY AS item(id,position)`,id,body.course_ids,
    );
    return bundle;
  });
}

async function grantCourses(tx,purchase) {
  await tx.$executeRawUnsafe(
    'UPDATE enrollments SET subscription_only=false WHERE user_id=$1::uuid AND course_id=ANY($2::uuid[]) AND subscription_only',
    String(purchase.user_id),purchase.course_ids,
  );
  await tx.$executeRawUnsafe(
    `INSERT INTO enrollments(id,user_id,course_id,status,progress_percent,enrolled_at)
     SELECT gen_random_uuid(),$1::uuid,course_id,'active',0,NOW() FROM unnest($2::uuid[]) selected(course_id)
     WHERE NOT EXISTS(SELECT 1 FROM enrollments e WHERE e.user_id=$1::uuid AND e.course_id=selected.course_id)
     ON CONFLICT DO NOTHING`,String(purchase.user_id),purchase.course_ids,
  );
  await tx.$executeRawUnsafe("UPDATE course_bundle_purchases SET status='paid' WHERE id=$1::uuid",String(purchase.id));
}

export function confirmBundleCheckout(session) {
  if(session.mode!=='payment' || session.payment_status!=='paid' || session.metadata?.type!=='gtech_course_bundle') return;
  const id=session.metadata.purchase_id;
  if(!/^[a-f0-9-]{36}$/i.test(id ?? '')) return;
  return prisma.$transaction(async tx=>{
    const [purchase]=await tx.$queryRawUnsafe(
      'SELECT * FROM course_bundle_purchases WHERE id=$1::uuid FOR UPDATE',id,
    );
    if(!purchase) return;
    if(String(purchase.user_id)!==session.client_reference_id || purchase.amount_cents!==session.amount_total ||
       purchase.currency.toLowerCase()!==session.currency || (purchase.stripe_session_id && purchase.stripe_session_id!==session.id)) {
      throw new HttpError(409,'Bundle payment could not be verified.');
    }
    if(purchase.status==='paid') return;
    await tx.$executeRawUnsafe(
      'UPDATE course_bundle_purchases SET stripe_session_id=$2 WHERE id=$1::uuid',id,session.id,
    );
    await grantCourses(tx,purchase);
  });
}

export async function buyCourseBundle(bundleId,userId) {
  const purchase=await prisma.$transaction(async tx=>{
    const [bundle]=await tx.$queryRawUnsafe('SELECT * FROM course_bundles WHERE id=$1::uuid AND published AND NOT recurring_monthly FOR UPDATE',bundleId);
    if(!bundle) throw new HttpError(404,'Bundle not found.');
    const [snapshot]=await tx.$queryRawUnsafe(
      `SELECT count(*)::int count,array_agg(c.id ORDER BY line.position) FILTER(WHERE (${eligibleCourse}) AND
        NOT EXISTS(SELECT 1 FROM enrollments e WHERE e.course_id=c.id AND e.user_id=$2::uuid AND e.status='dropped')) course_ids
       FROM course_bundle_courses line JOIN courses c ON c.id=line.course_id WHERE line.bundle_id=$1::uuid`,bundleId,userId,
    );
    if(!snapshot.count || snapshot.count!==snapshot.course_ids?.length) throw new HttpError(409,'This bundle is currently unavailable.');
    const [row]=await tx.$queryRawUnsafe(
      `INSERT INTO course_bundle_purchases(id,bundle_id,user_id,course_ids,amount_cents,currency,status)
       VALUES($1::uuid,$2::uuid,$3::uuid,$4::uuid[],$5,$6,'pending')
       ON CONFLICT(bundle_id,user_id) DO UPDATE SET bundle_id=EXCLUDED.bundle_id RETURNING *`,
       randomUUID(),bundleId,userId,snapshot.course_ids,bundle.price_cents,bundle.currency,
    );
    if(row.amount_cents===0 && row.status!=='paid') {await grantCourses(tx,row);row.status='paid';}
    return {...row,title:bundle.title};
  });
  if(purchase.status==='paid') return {status:'paid'};
  const id=String(purchase.id);
  if(purchase.stripe_session_id) {
    const session=await stripeCheckout.retrieve(purchase.stripe_session_id);
    if(session.payment_status==='paid') {await confirmBundleCheckout(session);return {status:'paid'};}
    if(session.status==='open' && session.url) return {status:'pending',url:session.url};
    if(session.status!=='expired') throw new HttpError(409,'The bundle payment is processing.');
  }
  const session=await stripeCheckout.create({
    mode:'payment',client_reference_id:userId,
    metadata:{type:'gtech_course_bundle',purchase_id:id},
    success_url:new URL('/courses?bundle=success',config.FRONTEND_URL).href,
    cancel_url:new URL('/courses',config.FRONTEND_URL).href,
    line_items:[{price_data:{currency:purchase.currency.toLowerCase(),unit_amount:purchase.amount_cents,
      product_data:{name:purchase.title}},quantity:1}],
  },`bundle-${id}-${purchase.stripe_session_id ?? 'initial'}`);
  await prisma.$executeRawUnsafe(
    `UPDATE course_bundle_purchases SET stripe_session_id=$2 WHERE id=$1::uuid AND status='pending'
     AND stripe_session_id IS NOT DISTINCT FROM $3::text`,id,session.id,purchase.stripe_session_id ?? null,
  );
  return {status:'pending',url:session.url};
}
