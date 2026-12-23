import { config } from '../config.js';
import { HttpError } from '../lib/http-error.js';
import { prisma } from '../lib/prisma.js';
import {
  capturePayPalOrder, createPayPalOrder, createStripeIntent, getMomoStatus, paypalApproval,
  requestMomoPayment, retrievePayPalOrder, retrieveStripeIntent,
} from './payments.js';
import { cancelVerifiedUnpaidStoreOrder, markReferenceOrderPaid, markStripeOrderPaid } from './order-lifecycle.js';
import { cents } from './store-shipping.js';

function assertAmount(order, amount, currency) {
  if (cents(order.total) !== amount || (order.payment_currency ?? config.PAYMENT_CURRENCY) !== currency?.toUpperCase()) {
    throw new HttpError(409, 'The provider amount or currency differs from this order.');
  }
}

function paypalUnit(order, details) {
  const unit = details.purchase_units?.find((item) => item.reference_id === String(order.id));
  if (!unit || details.purchase_units.length !== 1) throw new HttpError(409, 'The PayPal order could not be verified.');
  assertAmount(order, cents(unit.amount?.value), unit.amount?.currency_code);
  return unit;
}

async function initiateLocked(orderId, actorId, provider, phone) {
  return prisma.$transaction(async (tx) => {
    const [order] = await tx.$queryRawUnsafe(
      'SELECT * FROM orders WHERE id=$1::uuid AND user_id=$2::uuid FOR UPDATE', orderId, actorId,
    );
    if (!order) throw new HttpError(404, 'Order not found');
    if (order.status !== 'payment_pending' || order.payment_status !== 'pending') {
      throw new HttpError(409, 'Order is no longer awaiting payment.');
    }
    if (order.payment_provider !== provider) throw new HttpError(409, 'Use the payment method chosen for this order.');
    if (order.payment_review_required && !order.payment_reviewed_at) {
      throw new HttpError(409,'This order is awaiting a store review. Check Order History for updates.');
    }
    if (provider === 'momo' && !order.phone_number && !phone) throw new HttpError(422, 'Add a Mobile Money phone number.');
    const newReference = !order.payment_reference && !order.payment_intent_id;
    if (newReference && order.payment_started_at && Date.now() - order.payment_started_at.getTime() > 4 * 3600_000) {
      throw new HttpError(409, 'This payment needs to be reconciled before it can be retried.');
    }
    if (provider === 'momo' && phone && order.phone_number && phone.replace(/\D/g,'') !== order.phone_number.replace(/\D/g,'')) {
      throw new HttpError(409, 'Use the Mobile Money phone number on this order.');
    }
    await tx.$executeRawUnsafe(
      `UPDATE orders SET payment_started_at=COALESCE(payment_started_at,NOW()),
        payment_reference=CASE WHEN payment_provider='momo' THEN COALESCE(payment_reference,id::text)
          ELSE payment_reference END,
        phone_number=CASE WHEN payment_provider='momo' THEN COALESCE(phone_number,$2) ELSE phone_number END
       WHERE id=$1::uuid`, orderId, phone ?? null,
    );
  });
}

export async function resumeOrderPayment(orderId, actorId, provider, phone) {
  await initiateLocked(orderId, actorId, provider, phone);
  const result = await prisma.$transaction(async (tx) => {
    const [order] = await tx.$queryRawUnsafe(
      'SELECT * FROM orders WHERE id=$1::uuid AND user_id=$2::uuid FOR UPDATE', orderId, actorId,
    );
    if (!order || order.status !== 'payment_pending' || order.payment_provider !== provider || order.payment_status !== 'pending') {
      throw new HttpError(409, 'Order is no longer awaiting payment.');
    }
    const currency = order.payment_currency ?? config.PAYMENT_CURRENCY;
    const out = {
      order_id: orderId, provider, amount: String(order.total), currency,
      client_secret: null, approval_url: null, payment_reference: null, payment_complete: false,
    };
    if (provider === 'stripe') {
      if (!order.payment_intent_id) {
        const created = await createStripeIntent(order.total, { order_id: orderId, user_id: actorId }, currency, `store-${orderId}`);
        await tx.$executeRawUnsafe('UPDATE orders SET payment_intent_id=$1,updated_at=NOW() WHERE id=$2::uuid', created.payment_intent_id, orderId);
        return { ...out, client_secret: created.client_secret };
      }
      const intent = await retrieveStripeIntent(order.payment_intent_id);
      if (intent.metadata?.order_id !== orderId) throw new HttpError(409, 'The card payment could not be verified.');
      assertAmount(order, intent.amount, intent.currency);
      if (intent.status === 'succeeded') {
        assertAmount(order, intent.amount_received, intent.currency);
        return { ...out, payment_complete: true, paidReference: intent.id };
      }
      if (!['requires_payment_method', 'requires_confirmation', 'requires_action'].includes(intent.status)) {
        throw new HttpError(409, 'The card payment is being processed or is no longer payable.');
      }
      return { ...out, client_secret: intent.client_secret };
    }
    if (provider === 'paypal') {
      if (order.payment_reference) {
        const existing = await retrievePayPalOrder(order.payment_reference);
        paypalUnit(order, existing);
        if (existing.status === 'APPROVED' || existing.status === 'COMPLETED') {
          return { ...out, captureReference: order.payment_reference };
        }
        const url = paypalApproval(existing);
        if (!url) throw new HttpError(409, 'This PayPal payment is no longer available.');
        return { ...out, approval_url: url };
      }
      const created = await createPayPalOrder(order.total, orderId, currency);
      await tx.$executeRawUnsafe('UPDATE orders SET payment_reference=$1,updated_at=NOW() WHERE id=$2::uuid', created.paypal_order_id, orderId);
      return { ...out, approval_url: created.approval_url };
    }
    if (!order.provider_payment_requested_at && order.payment_reference === orderId) {
      const number = order.phone_number || phone;
      if (!number) throw new HttpError(422, 'Add a Mobile Money phone number.');
      await requestMomoPayment(order.total, number, orderId, currency, order.payment_reference);
      await tx.$executeRawUnsafe(
        'UPDATE orders SET provider_payment_requested_at=NOW(),phone_number=COALESCE(phone_number,$2) WHERE id=$1::uuid',
        orderId, number,
      );
    }
    return { ...out, payment_reference: order.payment_reference };
  }, { timeout: 30_000 });
  const { paidReference, captureReference, ...response } = result;
  if (paidReference) await markStripeOrderPaid(paidReference);
  if (captureReference) {
    const capture = await confirmPayPalStoreOrder(captureReference, actorId);
    response.payment_complete = capture.status === 'COMPLETED';
  }
  return response;
}

export async function confirmPayPalStoreOrder(reference, actorId) {
  const [order] = await prisma.$queryRawUnsafe(
    `SELECT * FROM orders WHERE payment_reference=$1 AND user_id=$2::uuid AND payment_provider='paypal'`,
    reference, actorId,
  );
  if (!order) throw new HttpError(404, 'PayPal order not found');
  if (order.payment_status === 'completed') return { status: 'COMPLETED', paypal_order_id: reference };
  if (order.status !== 'payment_pending' || order.payment_status !== 'pending') throw new HttpError(409, 'Order is no longer awaiting payment.');
  const details = await retrievePayPalOrder(reference);
  paypalUnit(order, details);
  const paid = details.status === 'APPROVED' ? await capturePayPalOrder(reference) : details;
  const unit = paypalUnit(order, paid);
  const captures = unit.payments?.captures ?? [];
  if (paid.status === 'COMPLETED' && captures.length === 1 && captures[0].status === 'COMPLETED') {
    assertAmount(order, cents(captures[0].amount?.value), captures[0].amount?.currency_code);
    await markReferenceOrderPaid(reference, actorId);
    return { status: 'COMPLETED', paypal_order_id: reference };
  }
  return { status: 'PENDING', paypal_order_id: reference };
}

export async function checkMomoStoreOrder(reference, actorId = null) {
  const [order] = await prisma.$queryRawUnsafe(
    `SELECT * FROM orders WHERE payment_reference=$1 AND payment_provider='momo'
     AND ($2::uuid IS NULL OR user_id=$2::uuid)`, reference, actorId,
  );
  if (!order) throw new HttpError(404, 'Payment reference not found');
  const status = await getMomoStatus(reference);
  if (status.status === 'SUCCESSFUL') {
    assertAmount(order, cents(status.amount), status.currency);
    if (status.externalId !== reference) throw new HttpError(409, 'The Mobile Money reference could not be verified.');
    await markReferenceOrderPaid(reference, actorId);
  }
  return { status: status.status };
}

export async function reconcileStorePayment(orderId, actorId) {
  const [order] = await prisma.$queryRawUnsafe('SELECT * FROM orders WHERE id=$1::uuid', orderId);
  if (!order) throw new HttpError(404, 'Order not found');
  if (order.payment_status !== 'pending' || order.status !== 'payment_pending') {
    return { status: order.payment_status, outcome: 'already_recorded' };
  }
  const provider = order.payment_provider;
  const reference = provider === 'stripe' ? order.payment_intent_id : order.payment_reference;
  if (!reference) throw new HttpError(409, 'There is no stored provider reference to verify.');
  let status;
  let completed = false;
  let unpaid = false;
  if (provider === 'stripe') {
    const intent = await retrieveStripeIntent(reference);
    if (intent.metadata?.order_id !== orderId) throw new HttpError(409, 'The card payment could not be verified.');
    assertAmount(order, intent.amount, intent.currency);
    status = intent.status;
    if (status === 'succeeded') {
      assertAmount(order, intent.amount_received, intent.currency);
      completed = Boolean(await markStripeOrderPaid(reference, intent));
    }
    unpaid = status === 'canceled';
  } else if (provider === 'paypal') {
    const details = await retrievePayPalOrder(reference);
    const unit = paypalUnit(order, details);
    status = details.status;
    const captures = unit.payments?.captures ?? [];
    if (status === 'COMPLETED' && captures.length === 1 && captures[0].status === 'COMPLETED') {
      assertAmount(order, cents(captures[0].amount?.value), captures[0].amount?.currency_code);
      completed = Boolean(await markReferenceOrderPaid(reference));
    }
    unpaid = status === 'VOIDED' && !captures.length;
  } else if (provider === 'momo') {
    const observed = await getMomoStatus(reference);
    if (observed.externalId !== reference) throw new HttpError(409, 'The Mobile Money reference could not be verified.');
    assertAmount(order, cents(observed.amount), observed.currency);
    status = observed.status;
    if (status === 'SUCCESSFUL') completed = Boolean(await markReferenceOrderPaid(reference));
    unpaid = status === 'FAILED';
  } else {
    throw new HttpError(409, 'Payment provider is unavailable.');
  }
  if (completed) return { status, outcome: 'paid' };
  if (unpaid && await cancelVerifiedUnpaidStoreOrder(orderId, provider, reference, actorId)) {
    return { status, outcome: 'cancelled' };
  }
  return { status, outcome: 'review' };
}
