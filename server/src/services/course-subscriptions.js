import { randomUUID } from 'node:crypto';
import { config } from '../config.js';
import { HttpError } from '../lib/http-error.js';
import { prisma } from '../lib/prisma.js';
import { eligibleBundleCourse } from './course-bundles.js';
import { stripeCheckout } from './payments.js';

const knownId = value=> typeof value==='string' ? value : value?.id;
const activeStatuses=new Set(['active','past_due','unpaid','paused']);

export async function beginCourseSubscription(bundleId,userId) {
  const plan=await prisma.$transaction(async tx=>{
    const [bundle]=await tx.$queryRawUnsafe(
      'SELECT * FROM course_bundles WHERE id=$1::uuid AND published AND recurring_monthly FOR UPDATE',bundleId,
    );
    if(!bundle) throw new HttpError(404,'Subscription plan not found.');
    const [snapshot]=await tx.$queryRawUnsafe(
      `SELECT count(*)::int count,array_agg(c.id ORDER BY line.position) FILTER(WHERE (${eligibleBundleCourse}) AND NOT EXISTS(
       SELECT 1 FROM enrollments e WHERE e.course_id=c.id AND e.user_id=$2::uuid AND e.status='dropped')) course_ids
       FROM course_bundle_courses line JOIN courses c ON c.id=line.course_id WHERE line.bundle_id=$1::uuid`,bundleId,userId,
    );
    if(!snapshot.count || snapshot.count!==snapshot.course_ids?.length) throw new HttpError(409,'This subscription is unavailable.');
    const [row]=await tx.$queryRawUnsafe(
      `INSERT INTO course_subscriptions(id,bundle_id,user_id,course_ids,amount_cents,currency)
       VALUES($1::uuid,$2::uuid,$3::uuid,$4::uuid[],$5,$6)
       ON CONFLICT(bundle_id,user_id) WHERE terminated_at IS NULL DO UPDATE SET bundle_id=EXCLUDED.bundle_id RETURNING *`,
      randomUUID(),bundleId,userId,snapshot.course_ids,bundle.price_cents,bundle.currency,
    );
    return {...row,title:bundle.title};
  });
  const id=String(plan.id);
  if(plan.stripe_subscription_id) return {status: new Date(plan.paid_until) > new Date() ? 'subscribed' : 'processing'};
  if(plan.stripe_session_id) {
    const session=await stripeCheckout.retrieve(plan.stripe_session_id);
    if(session.status==='complete' && knownId(session.subscription)) {
      const paidUntil=await updateCourseSubscription(knownId(session.subscription));
      return {status: paidUntil > new Date() ? 'subscribed' : 'processing'};
    }
    if(session.status==='open' && session.url) return {status:'pending',url:session.url};
    if(session.status!=='expired') throw new HttpError(409,'Subscription checkout is processing.');
  }
  const session=await stripeCheckout.create({
    mode:'subscription',client_reference_id:userId,
    metadata:{type:'gtech_course_subscription',subscription_id:id},
    subscription_data:{metadata:{type:'gtech_course_subscription',subscription_id:id}},
    line_items:[{quantity:1,price_data:{currency:plan.currency.toLowerCase(),unit_amount:plan.amount_cents,
      recurring:{interval:'month'},product_data:{name:plan.title}}}],
    success_url:new URL('/courses?bundle=success',config.FRONTEND_URL).href,
    cancel_url:new URL('/courses',config.FRONTEND_URL).href,
  },`course-plan-${id}-${plan.stripe_session_id ?? 'initial'}`);
  await prisma.$executeRawUnsafe(
    `UPDATE course_subscriptions SET stripe_session_id=$2 WHERE id=$1::uuid
     AND stripe_session_id IS NOT DISTINCT FROM $3::text AND terminated_at IS NULL`,id,session.id,plan.stripe_session_id ?? null,
  );
  return {status:'pending',url:session.url};
}

export function subscriptionPayment(remote,local) {
  const item=remote.items?.data?.[0];
  const price=item?.price;
  if(remote.items?.data?.length!==1 || price?.unit_amount!==local.amount_cents ||
     price?.currency!==local.currency.toLowerCase() || price?.recurring?.interval!=='month' || item.quantity!==1) {
    throw new HttpError(409,'Subscription terms could not be verified.');
  }
  const invoice=remote.latest_invoice;
  const currency=local.currency.toLowerCase();
  if (!activeStatuses.has(remote.status) || invoice?.status !== 'paid' ||
      !(invoice.amount_paid >= local.amount_cents) || invoice.currency !== currency) return null;
  const lines = invoice.lines?.data?.filter(line => {
    const details = line.parent?.subscription_item_details;
    return (details ? !details.proration && knownId(details.subscription_item) === item.id
      : line.type === 'subscription' && !line.proration && knownId(line.subscription_item) === item.id) &&
      knownId(line.pricing?.price_details?.price ?? line.price) === price.id &&
      line.currency === currency && line.amount === local.amount_cents && line.quantity === 1 &&
      Number.isSafeInteger(line.period?.start) && Number.isSafeInteger(line.period?.end) && line.period.end > line.period.start;
  }) ?? [];
  const end = item.current_period_end ?? remote.current_period_end;
  if (!item.id || !price.id || lines.length !== 1 || !Number.isSafeInteger(end) || lines[0].period.end > end) return null;
  return new Date(lines[0].period.end * 1000);
}

export async function updateCourseSubscription(providerId) {
  const remote=await stripeCheckout.subscription(providerId);
  const id=remote.metadata?.subscription_id;
  if(remote.metadata?.type!=='gtech_course_subscription'||!/^[a-f0-9-]{36}$/i.test(id ?? '')) return;
  return prisma.$transaction(async tx=>{
    const [known]=await tx.$queryRawUnsafe('SELECT * FROM course_subscriptions WHERE id=$1::uuid FOR UPDATE',id);
    if(!known || known.terminated_at || (known.stripe_subscription_id && known.stripe_subscription_id!==remote.id)) return null;
    const ended=['canceled','incomplete_expired'].includes(remote.status);
    const expires=ended ? null : subscriptionPayment(remote,known);
    const [saved]=await tx.$queryRawUnsafe(
      `UPDATE course_subscriptions SET stripe_subscription_id=$2,stripe_customer_id=$3,
       paid_until=GREATEST(paid_until,$4::timestamptz),terminated_at=CASE WHEN $5 THEN NOW() ELSE NULL END
       WHERE id=$1::uuid RETURNING paid_until`,id,remote.id,knownId(remote.customer) ?? null,expires,ended,
    );
    if(!expires || ended) return ended ? null : saved.paid_until;
    await tx.$executeRawUnsafe(
      `INSERT INTO enrollments(id,user_id,course_id,status,progress_percent,enrolled_at,subscription_only)
       SELECT gen_random_uuid(),$1::uuid,course_id,'active',0,NOW(),true FROM unnest($2::uuid[]) selected(course_id)
       WHERE NOT EXISTS(SELECT 1 FROM enrollments e WHERE e.user_id=$1::uuid AND e.course_id=selected.course_id)
       ON CONFLICT DO NOTHING`,String(known.user_id),known.course_ids,
    );
    return saved.paid_until;
  });
}

export async function handleLearningBillingEvent(event) {
  const remote=event.data.object;
  if(event.type.startsWith('customer.subscription.')) {
    if(remote.metadata?.type==='gtech_course_subscription') await updateCourseSubscription(remote.id);
  } else if(['invoice.paid','invoice.payment_failed'].includes(event.type)) {
    const id=knownId(remote.parent?.subscription_details?.subscription ?? remote.subscription);
    const types=remote.parent?.subscription_details?.metadata ?? remote.subscription_details?.metadata;
    if(id && types?.type==='gtech_course_subscription') await updateCourseSubscription(id);
  } else if(['checkout.session.completed','checkout.session.async_payment_succeeded'].includes(event.type) &&
    remote.metadata?.type==='gtech_course_subscription' && knownId(remote.subscription)) {
    await updateCourseSubscription(knownId(remote.subscription));
  }
}

export function myCourseSubscriptions(userId) {
  return prisma.$queryRawUnsafe(
    `SELECT s.id,s.bundle_id,b.title,s.paid_until,s.terminated_at,(s.stripe_customer_id IS NOT NULL AND s.terminated_at IS NULL) can_manage
     FROM course_subscriptions s JOIN course_bundles b ON b.id=s.bundle_id
     WHERE s.user_id=$1::uuid ORDER BY s.created_at DESC LIMIT 100`,userId,
  );
}

export async function courseBillingPortal(userId,id) {
  const [plan]=await prisma.$queryRawUnsafe(
    `SELECT stripe_customer_id FROM course_subscriptions WHERE id=$1::uuid AND user_id=$2::uuid AND terminated_at IS NULL`,id,userId,
  );
  if(!plan?.stripe_customer_id) throw new HttpError(404,'Active subscription not found.');
  const portal=await stripeCheckout.portal({customer:plan.stripe_customer_id,return_url:new URL('/courses/my-learning',config.FRONTEND_URL).href});
  return {url:portal.url};
}
