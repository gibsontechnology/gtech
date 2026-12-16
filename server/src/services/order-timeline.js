import { HttpError } from '../lib/http-error.js';
import { prisma } from '../lib/prisma.js';

export async function getOrderTimeline(orderId, userId = null) {
  const [order] = await prisma.$queryRawUnsafe(
    `SELECT o.status,o.tracking_number,o.shipping_carrier,
       COALESCE((SELECT jsonb_agg(jsonb_build_object(
         'id', e.id::text, 'kind', e.kind, 'occurred_at', e.occurred_at,
         'tracking_number', e.tracking_number, 'shipping_carrier', e.shipping_carrier
       ) ORDER BY e.occurred_at,e.id) FROM order_fulfillment_events e WHERE e.order_id=o.id), '[]'::jsonb) events
     FROM orders o WHERE o.id=$1::uuid AND ($2::uuid IS NULL OR o.user_id=$2::uuid)`, orderId, userId,
  );
  if (!order) throw new HttpError(404, 'Order not found');
  return order;
}
