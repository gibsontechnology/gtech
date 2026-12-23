import { config } from '../config.js';
import { HttpError } from '../lib/http-error.js';
import { prisma } from '../lib/prisma.js';
import { enqueueDurable } from '../jobs/durable.js';

export async function assertCheckoutVelocity(db,userId,maximum=config.STORE_MAX_OPEN_ORDERS) {
  if(!maximum) return;
  const [result]=await db.$queryRawUnsafe(
    `SELECT count(*)::int pending FROM orders WHERE user_id=$1::uuid
       AND status='payment_pending' AND payment_status='pending'`,userId,
  );
  if(result.pending>=maximum) throw new HttpError(409,'Resume or cancel one of your unpaid orders before starting another.');
}

export async function flagOrderForReview(db,orderId,providerAmount,giftAmount) {
  const threshold=config.STORE_REVIEW_THRESHOLD_CENTS;
  if(!threshold||providerAmount+giftAmount<threshold) return;
  await db.$executeRawUnsafe(
    `UPDATE orders SET payment_review_required=true,payment_review_reason='Order total exceeds configured review threshold'
     WHERE id=$1::uuid`,orderId,
  );
}

export async function approveStorePaymentReview(orderId,actorId) {
  return prisma.$transaction(async tx=>{
    const [row]=await tx.$queryRawUnsafe(
      `UPDATE orders SET payment_reviewed_at=NOW(),payment_reviewer=$2::uuid
       WHERE id=$1::uuid AND payment_review_required AND payment_reviewed_at IS NULL
       AND status IN ('payment_pending','paid') RETURNING payment_reviewed_at,status`,orderId,actorId,
    );
    if(!row) throw new HttpError(409,'This order does not have a pending review.');
    if(row.status==='paid') await enqueueDurable('process_paid_order',{order_id:orderId},{db:tx});
    return row;
  });
}
