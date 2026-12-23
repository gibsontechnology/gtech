import { enqueueDurable } from '../jobs/durable.js';
import { HttpError } from '../lib/http-error.js';
import { prisma } from '../lib/prisma.js';
import { refundProviders } from './payments.js';
import { lockOrder } from './order-returns.js';
import { cents, money } from './store-shipping.js';

async function updateRefundedOrder(tx, orderId) {
  await tx.$executeRawUnsafe(
    `UPDATE orders SET status='refunded',payment_status='refunded',updated_at=NOW()
     WHERE id=$1::uuid AND payment_status='completed' AND total+gift_card_amount>0
       AND total+gift_card_amount=(
         SELECT SUM(amount) FROM order_refunds WHERE order_id=$1::uuid AND status='succeeded'
       )`, orderId,
  );
}

export function requestRefund(orderId, actorId, {
  request_id, amount, reason, return_id = null, manual_reference = null, currency, gift_card = false,
}) {
  return prisma.$transaction(async (tx) => {
    const order = await lockOrder(tx, orderId);
    const [existing] = await tx.$queryRawUnsafe('SELECT * FROM order_refunds WHERE id=$1::uuid AND order_id=$2::uuid', request_id, orderId);
    if (existing) {
      if ((existing.provider === 'gift_card') === gift_card &&
        cents(existing.amount) === cents(amount) && existing.reason === reason && existing.return_id === return_id &&
        (!manual_reference || existing.provider_reference === manual_reference) && (!currency || existing.currency === currency)) return;
      throw new HttpError(409, 'This refund request ID was already used.');
    }
    if (order.payment_status !== 'completed' || !['delivered', 'completed'].includes(order.status)) {
      throw new HttpError(409, 'Refunds require a paid order that has been delivered or fulfilled.');
    }
    const provider = gift_card ? 'gift_card' : order.payment_provider;
    const isManual = provider === 'momo';
    if (isManual && (!manual_reference || !(order.payment_currency || currency))) {
      throw new HttpError(422, 'Enter the confirmed Mobile Money refund reference and original currency.');
    }
    if (!isManual && (manual_reference || (!gift_card && !refundProviders[provider]))) {
      throw new HttpError(422, 'This refund must use the original card or PayPal payment.');
    }
    const paymentCurrency = order.payment_currency ?? currency;
    if ((currency && order.payment_currency && currency !== order.payment_currency) ||
        !paymentCurrency || (!gift_card && !(provider === 'stripe' ? order.payment_intent_id : order.payment_reference))) {
      throw new HttpError(409, 'The currency or original payment reference could not be verified.');
    }
    if (gift_card) {
      const [use] = await tx.$queryRawUnsafe(
        `SELECT g.id FROM order_gift_card_uses u JOIN store_gift_cards g ON g.id=u.gift_card_id
         WHERE u.order_id=$1::uuid FOR UPDATE OF g`, orderId,
      );
      if (!use) throw new HttpError(409, 'The order has no gift card payment to restore.');
    }
    if (return_id) {
      const [entry] = await tx.$queryRawUnsafe(
        `SELECT r.status,LEAST(
           CEIL((i.total_price-i.discount_amount)*r.quantity*100/i.quantity)/100-COALESCE((
             SELECT SUM(f.amount) FROM order_refunds f WHERE f.return_id=r.id AND f.status<>'failed'
           ),0),
           i.total_price-i.discount_amount-COALESCE((
             SELECT SUM(f.amount) FROM order_refunds f JOIN order_returns previous ON previous.id=f.return_id
             WHERE previous.order_item_id=i.id AND f.status<>'failed'
           ),0)
         ) limit_amount FROM order_returns r
         JOIN order_items i ON i.id=r.order_item_id WHERE r.id=$1::uuid AND r.order_id=$2::uuid`, return_id, orderId,
      );
      if (!entry || entry.status !== 'received' || cents(amount) > cents(entry.limit_amount)) {
        throw new HttpError(409, 'A linked refund requires a received return and cannot exceed its merchandise value.');
      }
    }
    const [{ reserved }] = await tx.$queryRawUnsafe(
      `SELECT COALESCE(SUM(amount),0) reserved FROM order_refunds WHERE order_id=$1::uuid
       AND status<>'failed' AND (provider='gift_card')=$2`, orderId,gift_card,
    );
    const paidAmount = gift_card ? order.gift_card_amount : order.total;
    if (cents(amount) <= 0 || cents(amount) > cents(paidAmount) - cents(reserved)) {
      throw new HttpError(409, 'The refund exceeds the remaining order balance.');
    }
    const inserted = await tx.$executeRawUnsafe(
      `INSERT INTO order_refunds(id,order_id,return_id,amount,currency,reason,provider,status,provider_reference,requested_by)
       VALUES($1::uuid,$2::uuid,$3::uuid,$4::numeric,$5,$6,$7,$8,$9,$10::uuid) ON CONFLICT DO NOTHING`,
      request_id, orderId, return_id, money(cents(amount)), paymentCurrency, reason, provider,
      isManual || gift_card ? 'succeeded' : 'queued', manual_reference, actorId,
    );
    if (!inserted) throw new HttpError(409, 'A refund already exists for this request, reference, or return.');
    if (isManual || gift_card) await updateRefundedOrder(tx, orderId);
    else await enqueueDurable('process_order_refund', { refund_id: request_id }, { db: tx });
  });
}

const terminal = new Set(['succeeded', 'failed']);

async function claimRefund(id) {
  const [refund] = await prisma.$queryRawUnsafe(
    `UPDATE order_refunds f SET started_at=COALESCE(started_at,NOW()),attempts=attempts+1,updated_at=NOW()
     FROM orders o WHERE f.id=$1::uuid AND o.id=f.order_id AND f.status IN ('queued','pending')
     RETURNING f.*,o.total,o.payment_intent_id,o.payment_reference,
       (f.started_at < NOW()-INTERVAL '20 hours') retry_window_closed`, id,
  );
  return refund;
}

async function saveRefundResult(refund, result, retry = false) {
  await prisma.$transaction(async (tx) => {
    await lockOrder(tx, refund.order_id);
    const [updated] = await tx.$queryRawUnsafe(
      `UPDATE order_refunds SET status=$2,provider_reference=COALESCE($3,provider_reference),updated_at=NOW()
       WHERE id=$1::uuid AND attempts=$4 AND status IN ('queued','pending') RETURNING id`,
      refund.id, result.status, result.id ?? null, refund.attempts,
    );
    if (!updated) return;
    if (result.status === 'succeeded') await updateRefundedOrder(tx, refund.order_id);
    if (retry) await enqueueDurable('process_order_refund', { refund_id: refund.id }, {
      db: tx, runAt: new Date(Date.now() + Math.min(60, 2 ** refund.attempts) * 60_000),
    });
  });
}

export async function processOrderRefund(id, providers = refundProviders) {
  const refund = await claimRefund(id);
  if (!refund) return;
  const provider = providers[refund.provider];
  let result;
  try {
    if (refund.provider_reference) {
      result = await provider.retrieve(refund.provider_reference);
    } else {
      if (!refund.provider_payment_id && !refund.retry_window_closed) {
        const payment = await provider.payment(refund);
        if (payment.amount !== cents(refund.total) || payment.currency !== refund.currency) {
          return saveRefundResult(refund, { status: 'review' });
        }
        const [saved] = await prisma.$queryRawUnsafe(
          `UPDATE order_refunds SET provider_payment_id=$2 WHERE id=$1::uuid AND attempts=$3
           RETURNING provider_payment_id`, id, payment.id, refund.attempts,
        );
        if (!saved) return;
        refund.provider_payment_id = saved.provider_payment_id;
      }
      if (refund.retry_window_closed) {
        result = refund.provider_payment_id && await provider.recover?.(refund);
        if (!result) return saveRefundResult(refund, { status: 'review' });
      } else {
        result = await provider.create(refund);
      }
    }
  } catch {
    if (!refund.retry_window_closed && refund.attempts < 8) {
      return saveRefundResult(refund, { status: 'pending' }, true);
    }
    return saveRefundResult(refund, { status: 'review' });
  }
  if (!result.id || result.amount !== cents(refund.amount) || result.currency !== refund.currency ||
      (result.requestId && result.requestId !== refund.id)) {
    return saveRefundResult(refund, { status: 'review' });
  }
  const retry = !terminal.has(result.status) && refund.attempts < 8;
  return saveRefundResult(refund, { ...result, status: retry || terminal.has(result.status) ? result.status : 'review' }, retry);
}

export async function reconcileRefund(orderId, refundId, reference, providers = refundProviders) {
  const [refund] = await prisma.$queryRawUnsafe(
    `SELECT f.* FROM order_refunds f WHERE f.id=$1::uuid AND f.order_id=$2::uuid`, refundId, orderId,
  );
  if (!refund) throw new HttpError(404, 'Refund not found.');
  if (terminal.has(refund.status)) {
    if (refund.provider_reference === reference) return;
    throw new HttpError(409, 'This refund is already closed.');
  }
  if (refund.status !== 'review' || !refund.provider_payment_id) throw new HttpError(409, 'This refund is not ready for reconciliation.');
  let result;
  try { result = await providers[refund.provider].retrieve(reference); }
  catch { throw new HttpError(502, 'Unable to verify the refund with its provider.'); }
  if (result.id !== reference || result.amount !== cents(refund.amount) || result.currency !== refund.currency ||
      result.requestId !== refund.id || (refund.provider_reference && refund.provider_reference !== reference)) {
    throw new HttpError(409, 'The provider refund does not match this request.');
  }
  await prisma.$transaction(async (tx) => {
    await lockOrder(tx, orderId);
    const count = await tx.$executeRawUnsafe(
      `UPDATE order_refunds SET status=$2,provider_reference=$3,updated_at=NOW()
       WHERE id=$1::uuid AND status='review'`, refundId, terminal.has(result.status) ? result.status : 'review', reference,
    );
    if (count && result.status === 'succeeded') await updateRefundedOrder(tx, orderId);
  });
}
