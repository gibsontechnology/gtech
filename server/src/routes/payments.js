import { Router, raw } from 'express';
import { z } from 'zod';
import { config } from '../config.js';
import { requireUser } from '../auth/middleware.js';
import { asyncHandler, HttpError } from '../lib/http-error.js';
import { prisma } from '../lib/prisma.js';
import { verifyStripeWebhook } from '../services/payments.js';
import { markStripeOrderPaid, recordStripePaymentFailure } from '../services/order-lifecycle.js';
import { failCouponClaim, redeemCouponForPayment } from '../services/course-coupons.js';
import { checkMomoStoreOrder, confirmPayPalStoreOrder, resumeOrderPayment } from '../services/store-payment-recovery.js';
import { orderActivityLimiter } from '../middleware/security.js';

export const stripeWebhookRouter=Router(),paymentsRouter=Router();
const uuid=z.string().uuid();
stripeWebhookRouter.post('/api/v1/payments/stripe/webhook',raw({type:'application/json'}),asyncHandler(async(q,s)=>{const event=verifyStripeWebhook(q.body,q.get('stripe-signature')||''),pi=event.data.object;if(event.type==='payment_intent.succeeded'){const orderId=pi.metadata?.order_id,courseId=pi.metadata?.course_id;if(orderId)await markStripeOrderPaid(pi.id, pi);if(courseId&&pi.metadata?.type==='course_purchase'){const rows=await prisma.$queryRawUnsafe("UPDATE course_payments SET status='paid' WHERE payment_intent_id=$1 AND status<>'paid' RETURNING user_id,course_id",pi.id);if(rows.length){await redeemCouponForPayment(pi.id);await prisma.$executeRawUnsafe("INSERT INTO enrollments(id,user_id,course_id,status,progress_percent,enrolled_at) SELECT gen_random_uuid(),$1::uuid,$2::uuid,'active',0,NOW() WHERE NOT EXISTS(SELECT 1 FROM enrollments WHERE user_id=$1::uuid AND course_id=$2::uuid)",String(rows[0].user_id),String(rows[0].course_id));}}}else if(event.type==='payment_intent.payment_failed'){if(pi.metadata?.order_id)await recordStripePaymentFailure(pi.id);await failCouponClaim(pi.id);await prisma.$executeRawUnsafe("UPDATE course_payments SET status='failed' WHERE payment_intent_id=$1 AND status<>'paid'",pi.id);}s.json({received:true});}));
const paypalId = z.string().regex(/^[A-Z0-9]{1,36}$/);
const phoneNumber = z.string().trim().regex(/^\+?[0-9][0-9\s()-]{6,28}$/).optional();
for (const provider of ['stripe','paypal','momo']) {
  paymentsRouter.post(`/${provider}/intent/:id`, requireUser, orderActivityLimiter, asyncHandler(async (q,s) => {
    const phone = provider === 'momo' ? phoneNumber.parse(q.query.phone_number) : undefined;
    const result = await resumeOrderPayment(uuid.parse(q.params.id), String(q.user.id), provider, phone);
    s.set('Cache-Control', 'private, no-store').json(result);
  }));
}
paymentsRouter.post('/paypal/capture/:id', requireUser, orderActivityLimiter, asyncHandler(async (q,s) => {
  s.json(await confirmPayPalStoreOrder(paypalId.parse(q.params.id), String(q.user.id)));
}));
paymentsRouter.post('/momo/callback', asyncHandler(async (q,s) => {
  if (!config.MOMO_CALLBACK_SECRET) throw new HttpError(503,'MoMo callback is not configured');
  if (String(q.query.secret ?? '') !== config.MOMO_CALLBACK_SECRET) throw new HttpError(403,'Invalid callback secret');
  const reference = uuid.safeParse(q.body?.externalId);
  if (!reference.success) return s.json({ status: 'ignored' });
  await checkMomoStoreOrder(reference.data);
  s.json({ status: 'ok' });
}));
paymentsRouter.get('/momo/status/:reference', requireUser, orderActivityLimiter, asyncHandler(async (q,s) => {
  s.set('Cache-Control', 'private, no-store').json(await checkMomoStoreOrder(uuid.parse(q.params.reference), String(q.user.id)));
}));
