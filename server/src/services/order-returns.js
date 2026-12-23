import { randomUUID } from 'node:crypto';
import { HttpError } from '../lib/http-error.js';
import { prisma } from '../lib/prisma.js';

export async function lockOrder(tx, orderId, userId = null) {
  const [order] = await tx.$queryRawUnsafe(
    'SELECT * FROM orders WHERE id=$1::uuid AND ($2::uuid IS NULL OR user_id=$2::uuid) FOR UPDATE',
    orderId, userId,
  );
  if (!order) throw new HttpError(404, 'Order not found.');
  return order;
}

export async function afterSales(orderId, userId = null) {
  const [order] = await prisma.$queryRawUnsafe(
    `SELECT o.status,o.payment_status,o.payment_provider,o.payment_currency,
       (o.status IN ('delivered','completed') OR (o.status='refunded' AND (
         o.delivered_at IS NOT NULL OR EXISTS(SELECT 1 FROM order_fulfillment_events e WHERE e.order_id=o.id AND e.kind='completed')
       ))) can_return,
       COALESCE((SELECT jsonb_agg(jsonb_build_object(
         'id', r.id, 'order_item_id', r.order_item_id, 'quantity', r.quantity, 'reason', r.reason,
         'status', r.status, 'restocked_quantity', r.restocked_quantity, 'requested_at', r.requested_at
       ) ORDER BY r.requested_at DESC,r.id) FROM order_returns r WHERE r.order_id=o.id),'[]'::jsonb) returns,
       COALESCE((SELECT jsonb_agg(jsonb_build_object(
         'id', f.id, 'return_id', f.return_id, 'amount', f.amount::text, 'currency', f.currency,
         'status', f.status, 'created_at', f.created_at, 'provider',f.provider,
         'provider_reference', CASE WHEN $2::uuid IS NULL THEN f.provider_reference END
       ) ORDER BY f.created_at DESC,f.id) FROM order_refunds f WHERE f.order_id=o.id),'[]'::jsonb) refunds,
       (o.total-COALESCE((SELECT SUM(amount) FROM order_refunds f WHERE f.order_id=o.id AND f.status<>'failed' AND f.provider<>'gift_card'),0))::text remaining,
       (o.gift_card_amount-COALESCE((SELECT SUM(amount) FROM order_refunds f
          WHERE f.order_id=o.id AND f.provider='gift_card' AND f.status='succeeded'),0))::text gift_remaining
     FROM orders o WHERE o.id=$1::uuid AND ($2::uuid IS NULL OR o.user_id=$2::uuid)`, orderId, userId,
  );
  if (!order) throw new HttpError(404, 'Order not found.');
  return order;
}

export function requestReturn(orderId, userId, { request_id, order_item_id, quantity, reason }) {
  return prisma.$transaction(async (tx) => {
    const order = await lockOrder(tx, orderId, userId);
    const [existing] = await tx.$queryRawUnsafe('SELECT * FROM order_returns WHERE id=$1::uuid AND order_id=$2::uuid', request_id, orderId);
    if (existing) {
      if (existing.order_item_id === order_item_id && existing.quantity === quantity && existing.reason === reason) return existing.id;
      throw new HttpError(409, 'This return request was already used.');
    }
    if (!['delivered', 'completed', 'refunded'].includes(order.status) ||
        !['completed', 'refunded'].includes(order.payment_status) ||
        (order.status === 'refunded' && !order.delivered_at && !(await tx.$queryRawUnsafe(
          "SELECT 1 FROM order_fulfillment_events WHERE order_id=$1::uuid AND kind='completed'", orderId,
        )).length)) {
      throw new HttpError(409, 'Returns can be requested after delivery or fulfillment.');
    }
    const [item] = await tx.$queryRawUnsafe(
      `SELECT i.quantity-COALESCE((SELECT SUM(r.quantity) FROM order_returns r
       WHERE r.order_item_id=i.id AND r.status<>'rejected'),0)::int remaining
       FROM order_items i WHERE i.id=$1::uuid AND i.order_id=$2::uuid`, order_item_id, orderId,
    );
    if (!item) throw new HttpError(404, 'Order item not found.');
    if (quantity > item.remaining) throw new HttpError(409, 'Return quantity exceeds the available units for that item.');

    const inserted = await tx.$executeRawUnsafe(
      `INSERT INTO order_returns(id,order_id,order_item_id,quantity,reason)
       VALUES($1::uuid,$2::uuid,$3::uuid,$4,$5) ON CONFLICT(id) DO NOTHING`,
      request_id, orderId, order_item_id, quantity, reason,
    );
    if (!inserted) throw new HttpError(409, 'This return request was already used.');
    return request_id;
  });
}

async function restock(tx, orderId, entry, count) {
  const [item] = await tx.$queryRawUnsafe(
    'SELECT product_id,variant_id FROM order_items WHERE id=$1::uuid AND order_id=$2::uuid', entry.order_item_id, orderId,
  );
  await tx.$queryRawUnsafe('SELECT id FROM products WHERE id=$1::uuid FOR UPDATE', item.product_id);
  const [stock] = item.variant_id ? await tx.$queryRawUnsafe(
    `UPDATE product_variants SET stock_quantity=stock_quantity+$1,revision=revision+1,updated_at=NOW()
     WHERE product_id=$2::uuid AND id=$3::uuid RETURNING stock_quantity`,
    count, item.product_id, item.variant_id,
  ) : await tx.$queryRawUnsafe(
    `UPDATE products SET stock_quantity=stock_quantity+$1,in_stock=TRUE,updated_at=NOW()
     WHERE id=$2::uuid RETURNING stock_quantity`, count, item.product_id,
  );
  if (!stock) throw new HttpError(409, 'The original inventory item is unavailable for restocking.');
  await tx.$executeRawUnsafe(
    `INSERT INTO order_inventory_movements(id,order_id,product_id,variant_id,kind,quantity_delta,stock_after,return_id)
     VALUES($1::uuid,$2::uuid,$3::uuid,$4::uuid,'restocked',$5,$6,$7::uuid)`,
    randomUUID(), orderId, item.product_id, item.variant_id, count, stock.stock_quantity, entry.id,
  );
}

export function updateReturn(orderId, returnId, actorId, { status, restock_quantity }) {
  return prisma.$transaction(async (tx) => {
    await lockOrder(tx, orderId);
    const [entry] = await tx.$queryRawUnsafe('SELECT * FROM order_returns WHERE id=$1::uuid AND order_id=$2::uuid', returnId, orderId);
    if (!entry) throw new HttpError(404, 'Return not found.');
    if (entry.status === status && (status !== 'received' || entry.restocked_quantity === restock_quantity)) return;
    if (status === 'received') {
      if (entry.status !== 'approved') throw new HttpError(409, 'Approve the return before receiving it.');
      if (restock_quantity > entry.quantity) throw new HttpError(422, 'Restock quantity cannot exceed the approved units.');
      if (restock_quantity > 0) await restock(tx, orderId, entry, restock_quantity);
      await tx.$executeRawUnsafe(
        `UPDATE order_returns SET status='received',received_at=NOW(),received_by=$2::uuid,restocked_quantity=$3
         WHERE id=$1::uuid`, returnId, actorId, restock_quantity,
      );
    } else {
      if (entry.status !== 'requested') throw new HttpError(409, 'Only requested returns can be reviewed.');
      await tx.$executeRawUnsafe(
        'UPDATE order_returns SET status=$2,reviewed_at=NOW(),reviewed_by=$3::uuid WHERE id=$1::uuid',
        returnId, status, actorId,
      );
    }
  });
}
