import { prisma } from '../lib/prisma.js';
import { enqueueDurable } from './durable.js';
import { cancelExpiredOrders } from '../services/order-lifecycle.js';
import { beginFulfillment } from '../services/order-fulfillment.js';

export function processPaidOrder(orderId) {
  return prisma.$transaction(async (tx) => {
    const order = await beginFulfillment(tx, orderId, { source: 'system' });
    return { status: order ? 'processed' : 'already_processed', order_id: orderId };
  });
}
export function enqueuePaidOrder(orderId){return enqueueDurable('process_paid_order',{order_id:orderId},{maxAttempts:5});}
export async function cancelStaleOrders(){return{cancelled:await cancelExpiredOrders()};}
