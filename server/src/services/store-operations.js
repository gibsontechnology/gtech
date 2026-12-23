import { config } from '../config.js';
import { prisma } from '../lib/prisma.js';

export function listOrdersForStaff({ skip, limit, status, payment, search }) {
  return prisma.$queryRawUnsafe(
    `SELECT * FROM orders WHERE ($1::text IS NULL OR status::text=$1)
     AND ($2::text IS NULL OR payment_status::text=$2)
     AND ($3::text IS NULL OR LEFT(id::text,length($3))=lower($3)
       OR position(lower($3) in lower(COALESCE(billing_email,'')))>0
       OR position(lower($3) in lower(COALESCE(billing_name,'')))>0)
     ORDER BY created_at DESC,id OFFSET $4 LIMIT $5`, status ?? null, payment ?? null, search ?? null, skip, limit,
  );
}

export async function storeOperations(days) {
  const metrics = await prisma.$queryRawUnsafe(
    `WITH orders_in_period AS (
       SELECT id,user_id,total,payment_status,status,COALESCE(payment_currency,$2) currency FROM orders
       WHERE created_at >= NOW()-make_interval(days=>$1::int)
     ), refunds AS (
       SELECT r.order_id,sum(r.amount) amount FROM order_refunds r JOIN orders_in_period o ON o.id=r.order_id
       WHERE r.status='succeeded' AND r.provider<>'gift_card' GROUP BY r.order_id
     ), customers AS (
       SELECT o.currency,o.user_id,COUNT(*) orders,SUM(o.total-COALESCE(r.amount,0)) net
       FROM orders_in_period o LEFT JOIN refunds r ON r.order_id=o.id
       WHERE o.payment_status IN ('completed','refunded') GROUP BY o.currency,o.user_id
     ), sales AS (
       SELECT currency,COUNT(*)::int paying_customers,ROUND(AVG(net),2)::text net_per_buyer
       FROM customers GROUP BY currency
     )
     SELECT o.currency,COUNT(*)::int checkouts,
       COUNT(*) FILTER(WHERE payment_status IN ('completed','refunded'))::int paid,
       COUNT(*) FILTER(WHERE status='cancelled')::int cancelled,
       COUNT(*) FILTER(WHERE payment_status='failed' OR EXISTS(
         SELECT 1 FROM order_fulfillment_events e WHERE e.order_id=o.id AND e.kind='payment_failed'))::int failed_payment,
       COALESCE(ROUND(AVG(total) FILTER(WHERE payment_status IN ('completed','refunded')),2),0)::text average_order_value,
       SUM(CASE WHEN payment_status IN ('completed','refunded') THEN total-COALESCE(r.amount,0) ELSE 0 END)::text net,
       COALESCE(MAX(s.paying_customers),0) paying_customers,COALESCE(MAX(s.net_per_buyer),'0.00') net_per_buyer
     FROM orders_in_period o LEFT JOIN refunds r ON r.order_id=o.id LEFT JOIN sales s ON s.currency=o.currency
     GROUP BY o.currency ORDER BY o.currency`, days, config.PAYMENT_CURRENCY,
  );
  const providers = await prisma.$queryRawUnsafe(
    `SELECT payment_provider::text provider,COUNT(*) FILTER(WHERE payment_status='pending')::int pending,
     COUNT(*) FILTER(WHERE status='payment_pending' AND (payment_started_at IS NOT NULL OR payment_reference IS NOT NULL
       OR payment_intent_id IS NOT NULL) AND created_at<NOW()-INTERVAL '24 hours')::int awaiting_review
     FROM orders WHERE payment_provider IS NOT NULL GROUP BY payment_provider ORDER BY payment_provider`,
  );
  const lifetime = await prisma.$queryRawUnsafe(
    `WITH paid AS (
       SELECT id,user_id,total,COALESCE(payment_currency,$1) currency FROM orders
       WHERE user_id IS NOT NULL AND payment_status IN ('completed','refunded')
     ), refunds AS (
       SELECT p.id,SUM(r.amount) total FROM paid p JOIN order_refunds r ON r.order_id=p.id
       WHERE r.status='succeeded' AND r.provider<>'gift_card' GROUP BY p.id
     ), customers AS (
       SELECT p.currency,p.user_id,COUNT(*) paid_orders,SUM(p.total-COALESCE(r.total,0)) net
       FROM paid p LEFT JOIN refunds r ON r.id=p.id GROUP BY p.currency,p.user_id
     ) SELECT currency,COUNT(*)::int customers,COUNT(*) FILTER(WHERE paid_orders>1)::int repeat_customers,
       ROUND(AVG(net),2)::text lifetime_net_per_customer FROM customers GROUP BY currency ORDER BY currency`,
    config.PAYMENT_CURRENCY,
  );
  return { days, metrics, providers, lifetime };
}

export function orderPaymentIndicators(orderId) {
  return prisma.$queryRawUnsafe(
    `WITH target AS (SELECT * FROM orders WHERE id=$1::uuid),
       recent AS (
         SELECT o.id,o.payment_status,o.status FROM orders o JOIN target t ON o.user_id=t.user_id
         WHERE o.created_at>=NOW()-INTERVAL '24 hours'
       )
     SELECT t.id,COUNT(r.id)::int recent_checkouts,
       COUNT(r.id) FILTER(WHERE r.payment_status='failed' OR EXISTS(
          SELECT 1 FROM order_fulfillment_events f WHERE f.order_id=r.id AND f.kind='payment_failed'))::int recent_failed_orders,
       COUNT(r.id) FILTER(WHERE r.status='payment_pending')::int recent_open_orders,
       EXISTS(SELECT 1 FROM orders o WHERE NULLIF(t.payment_intent_id,'') IS NOT NULL
         AND o.id<>t.id AND o.payment_intent_id=t.payment_intent_id
         OR NULLIF(t.payment_reference,'') IS NOT NULL AND o.id<>t.id AND o.payment_provider=t.payment_provider
            AND o.payment_reference=t.payment_reference) repeated_reference
     FROM target t LEFT JOIN recent r ON true GROUP BY t.id,t.payment_intent_id,t.payment_reference,t.payment_provider`, orderId,
  );
}
