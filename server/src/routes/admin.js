import { Router } from 'express';
import { z } from 'zod';
import { config } from '../config.js';
import { requireAdmin, requirePermissions } from '../auth/middleware.js';
import { asyncHandler, HttpError } from '../lib/http-error.js';
import { prisma } from '../lib/prisma.js';
import { orderOut } from './ecommerce.js';
import { cancelUnpaidOrder } from '../services/order-lifecycle.js';
import { updateFulfillment } from '../services/order-fulfillment.js';
import { getOrderTimeline } from '../services/order-timeline.js';
import { afterSales, updateReturn } from '../services/order-returns.js';
import { reconcileRefund, requestRefund } from '../services/order-refunds.js';
import { limit10, orderActivityLimiter } from '../middleware/security.js';
import { listOrdersForStaff, orderPaymentIndicators, storeOperations } from '../services/store-operations.js';
import { reconcileStorePayment } from '../services/store-payment-recovery.js';
import { providerHealth } from '../services/store-provider-health.js';
import { approveStorePaymentReview } from '../services/store-payment-controls.js';

export const adminRouter=Router();
const uuid=z.string().uuid().transform((id) => id.toLowerCase());
const userOut=(x)=>({id:String(x.id),email:x.email,full_name:x.full_name,role:x.role,is_active:x.is_active,is_verified:x.is_verified,created_at:x.created_at,updated_at:x.updated_at});
const ecommerceStaff = requirePermissions('manage_ecommerce');
const orderList = z.object({
  skip: z.coerce.number().int().min(0).max(1_000_000).default(0),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  status: z.enum(['pending','payment_pending','paid','processing','shipped','delivered','completed','cancelled','refunded']).optional(),
  payment: z.enum(['pending','completed','failed','refunded']).optional(),
  search: z.string().trim().min(2).max(100).optional(),
});
const statusChange = z.object({
  status: z.enum(['processing', 'shipped', 'delivered', 'completed', 'cancelled']),
  tracking_number: z.string().trim().min(3).max(255).optional(),
  shipping_carrier: z.string().trim().min(2).max(100).optional(),
});

adminRouter.get('/orders', ...ecommerceStaff, asyncHandler(async (q, s) => {
  const rows = await listOrdersForStaff(orderList.parse(q.query));
  s.set('Cache-Control', 'private, no-store').json(await Promise.all(rows.map((order) => orderOut(order))));
}));
adminRouter.get('/orders/operations', ...ecommerceStaff, limit10, asyncHandler(async (q,s) => {
  const { days } = z.object({ days: z.coerce.number().int().min(1).max(365).default(30) }).parse(q.query);
  s.set('Cache-Control', 'private, no-store').json(await storeOperations(days));
}));
adminRouter.get('/orders/provider-health', ...ecommerceStaff, limit10, asyncHandler(async (_q,s) => {
  s.set('Cache-Control','private, no-store').json(await providerHealth());
}));
adminRouter.post('/orders/:id/payment/reconcile', ...requireAdmin, limit10, asyncHandler(async (q,s) => {
  const result = await reconcileStorePayment(uuid.parse(q.params.id), String(q.user.id));
  s.set('Cache-Control', 'private, no-store').json(result);
}));
adminRouter.get('/orders/:id/payment/indicators', ...ecommerceStaff, limit10, asyncHandler(async (q,s) => {
  const [indicators] = await orderPaymentIndicators(uuid.parse(q.params.id));
  if (!indicators) throw new HttpError(404, 'Order not found');
  s.set('Cache-Control','private, no-store').json(indicators);
}));
adminRouter.post('/orders/:id/payment/approve',...requireAdmin,limit10,asyncHandler(async(q,s)=>{
  s.json(await approveStorePaymentReview(uuid.parse(q.params.id),String(q.user.id)));
}));
adminRouter.get('/orders/:id/timeline', ...ecommerceStaff, limit10, asyncHandler(async (q, s) => {
  s.set('Cache-Control', 'private, no-store').json(await getOrderTimeline(uuid.parse(q.params.id)));
}));
adminRouter.patch('/orders/:id/status', ...ecommerceStaff, limit10, asyncHandler(async (q, s) => {
  const id = uuid.parse(q.params.id);
  const body = statusChange.parse({ ...q.body, status: q.body?.status ?? q.query.new_status });
  const actorId = String(q.user.id);
  const order = body.status === 'cancelled' ? await cancelUnpaidOrder(id, actorId) : await updateFulfillment(id, body, actorId);
  s.set('Cache-Control', 'private, no-store').json(await orderOut(order));
}));

const returnReview = z.discriminatedUnion('status', [
  z.object({ status: z.enum(['approved', 'rejected']) }),
  z.object({ status: z.literal('received'), restock_quantity: z.number().int().min(0).max(1000) }),
]);
const providerReference = z.string().trim().min(3).max(255).regex(/^[\w.-]+$/);
const refundRequest = z.object({
  request_id: uuid,
  amount: z.string().trim().regex(/^\d{1,8}(?:\.\d{1,2})?$/).refine((value) => Number(value) > 0),
  reason: z.string().trim().min(3).max(500),
  return_id: uuid.optional(),
  manual_reference: providerReference.optional(),
  currency: z.enum(['USD', 'EUR','LRD']).optional(),
  gift_card: z.boolean().optional(),
});
adminRouter.get('/orders/:id/returns', ...ecommerceStaff, orderActivityLimiter, asyncHandler(async (q, s) => {
  s.set('Cache-Control', 'private, no-store').json(await afterSales(uuid.parse(q.params.id)));
}));
adminRouter.patch('/orders/:id/returns/:returnId', ...ecommerceStaff, orderActivityLimiter, asyncHandler(async (q, s) => {
  const id = uuid.parse(q.params.id);
  await updateReturn(id, uuid.parse(q.params.returnId), String(q.user.id), returnReview.parse(q.body));
  s.set('Cache-Control', 'private, no-store').json(await afterSales(id));
}));
adminRouter.post('/orders/:id/refunds', ...requireAdmin, orderActivityLimiter, asyncHandler(async (q, s) => {
  const id = uuid.parse(q.params.id);
  await requestRefund(id, String(q.user.id), refundRequest.parse(q.body));
  s.status(202).set('Cache-Control', 'private, no-store').json(await afterSales(id));
}));
adminRouter.patch('/orders/:id/refunds/:refundId', ...requireAdmin, orderActivityLimiter, asyncHandler(async (q, s) => {
  const id = uuid.parse(q.params.id);
  const { reference } = z.object({ reference: providerReference }).parse(q.body);
  await reconcileRefund(id, uuid.parse(q.params.refundId), reference);
  s.set('Cache-Control', 'private, no-store').json(await afterSales(id));
}));

adminRouter.use(requireAdmin);
adminRouter.get('/analytics',asyncHandler(async(_q,s)=>{const stats=(await prisma.$queryRawUnsafe("SELECT COALESCE((SELECT SUM(total) FROM orders WHERE payment_status='completed'),0) total_revenue,(SELECT COUNT(*)::int FROM orders) total_orders,(SELECT COUNT(*)::int FROM users) total_users,(SELECT COUNT(*)::int FROM products WHERE is_active=TRUE) total_products,(SELECT COUNT(*)::int FROM orders WHERE status='payment_pending') pending_orders"))[0],revenue=await prisma.$queryRawUnsafe("SELECT TO_CHAR(created_at,'YYYY-MM') month,SUM(total) revenue FROM orders WHERE payment_status='completed' GROUP BY month ORDER BY month LIMIT 12"),sales=await prisma.$queryRawUnsafe('SELECT product_name name,SUM(quantity) value FROM order_items GROUP BY product_name ORDER BY SUM(quantity) DESC LIMIT 10');s.json({stats:{total_revenue:Number(stats.total_revenue),total_orders:stats.total_orders,total_users:stats.total_users,total_products:stats.total_products,pending_orders:stats.pending_orders},revenue_by_month:revenue.map((x)=>({month:x.month,revenue:Number(x.revenue)})),product_sales:sales.map((x)=>({name:x.name,value:Number(x.value)}))});}));
adminRouter.get('/users',asyncHandler(async(q,s)=>{const skip=z.coerce.number().int().default(0).parse(q.query.skip),limit=z.coerce.number().int().default(50).parse(q.query.limit);s.json((await prisma.$queryRawUnsafe('SELECT * FROM users ORDER BY created_at DESC OFFSET $1 LIMIT $2',skip,limit)).map(userOut));}));
adminRouter.patch('/users/:id',asyncHandler(async(q,s)=>{const id=uuid.parse(q.params.id),b=z.object({full_name:z.string().nullable().optional(),role:z.enum(['user','admin','superadmin']).nullable().optional(),is_active:z.boolean().nullable().optional(),is_verified:z.boolean().nullable().optional()}).parse(q.body),e=Object.entries(b).filter(([,v])=>v!==null&&v!==undefined),v=e.map(([,x])=>x);v.push(id);const rows=await prisma.$queryRawUnsafe(`UPDATE users SET ${e.map(([k],i)=>`${k}=$${i+1}`).join(',')}${e.length?',':''}updated_at=NOW() WHERE id=$${v.length}::uuid RETURNING *`,...v);if(!rows.length)throw new HttpError(404,'User not found');s.json(userOut(rows[0]));}));
adminRouter.delete('/users/:id',asyncHandler(async(q,s)=>{const n=await prisma.$executeRawUnsafe('DELETE FROM users WHERE id=$1::uuid',uuid.parse(q.params.id));if(!n)throw new HttpError(404,'User not found');s.status(204).end();}));
adminRouter.get('/system-status',(_q,s)=>{const ok=Boolean(config.SMTP_HOST&&config.SMTP_USER&&config.SMTP_PASSWORD);s.json({smtp_configured:ok,smtp_warning:ok?null:'SMTP is not configured. Email verification and order confirmation emails will not be sent. Set SMTP_HOST, SMTP_USER, and SMTP_PASSWORD in your .env file.'});});
