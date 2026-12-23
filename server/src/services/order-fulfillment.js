import { enqueueDurable } from '../jobs/durable.js';
import { HttpError } from '../lib/http-error.js';
import { prisma } from '../lib/prisma.js';

export async function recordOrderEvent(db, orderId, kind, { source, actorId, trackingNumber, carrier }) {
  await db.$executeRawUnsafe(
    `INSERT INTO order_fulfillment_events(order_id,kind,source,actor_id,tracking_number,shipping_carrier)
     VALUES($1::uuid,$2,$3,$4::uuid,$5,$6) ON CONFLICT(order_id,kind) DO NOTHING`,
    orderId, kind, source, actorId ?? null, trackingNumber ?? null, carrier ?? null,
  );
}

const allowed = {
  paid: ['processing'],
  processing: ['shipped', 'completed'],
  shipped: ['delivered'],
  delivered: ['completed'],
};

export function updateFulfillment(orderId, { status, tracking_number, shipping_carrier }, actorId) {
  if (status === 'shipped' && !tracking_number) {
    throw new HttpError(422, 'A tracking number is required when shipping an order.');
  }
  return prisma.$transaction(async (tx) => {
    const [current] = await tx.$queryRawUnsafe('SELECT * FROM orders WHERE id=$1::uuid FOR UPDATE', orderId);
    if (!current) throw new HttpError(404, 'Order not found');
    if (current.status === status) {
      if (status !== 'shipped' || (current.tracking_number === tracking_number &&
        (!shipping_carrier || current.shipping_carrier === shipping_carrier))) return current;
      throw new HttpError(409, 'This shipment already has tracking information.');
    }
    if (!allowed[current.status]?.includes(status)) {
      throw new HttpError(409, `Cannot move an order from ${current.status} to ${status}`);
    }
    if (status === 'processing') {
      if(current.payment_review_required && !current.payment_reviewed_at) throw new HttpError(409,'Approve the payment review first.');
      return beginFulfillment(tx, orderId, { source: 'staff', actorId });
    }

    const [order] = await tx.$queryRawUnsafe(
      `UPDATE orders SET status=$1::text::orderstatus,
       tracking_number=CASE WHEN $1::text='shipped' THEN $2 ELSE tracking_number END,
       shipping_carrier=CASE WHEN $1::text='shipped' THEN COALESCE($3,shipping_carrier) ELSE shipping_carrier END,
       shipped_at=CASE WHEN $1::text='shipped' THEN NOW() ELSE shipped_at END,
       delivered_at=CASE WHEN $1::text='delivered' THEN NOW() ELSE delivered_at END,
       updated_at=NOW() WHERE id=$4::uuid RETURNING *`,
      status, tracking_number ?? null, shipping_carrier ?? null, orderId,
    );
    await recordOrderEvent(tx, orderId, status, {
      source: 'staff', actorId,
      trackingNumber: status === 'shipped' ? order.tracking_number : null,
      carrier: status === 'shipped' ? order.shipping_carrier : null,
    });
    return order;
  });
}

export async function beginFulfillment(tx, orderId, event) {
  const [order] = await tx.$queryRawUnsafe(
    `UPDATE orders SET status='processing',updated_at=NOW() WHERE id=$1::uuid AND status='paid'
     AND (NOT payment_review_required OR payment_reviewed_at IS NOT NULL) RETURNING *`, orderId,
  );
  if (!order) return null;
  await recordOrderEvent(tx, orderId, 'processing', event);

  if (order.billing_email) {
    const items = await tx.$queryRawUnsafe('SELECT * FROM order_items WHERE order_id=$1::uuid', orderId);
    await enqueueDurable('send_order_confirmation', {
      email: order.billing_email,
      name: order.billing_name || 'Customer',
      order_id: orderId,
      total: String(order.total),
      items: items.map((item) => ({
        name: [item.product_name, item.variant_title, item.sku].filter(Boolean).join(' · '),
        quantity: item.quantity,
        total: String(item.total_price),
      })),
    }, { db: tx });
  }
  return order;
}
