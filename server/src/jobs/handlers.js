import { processPaidOrder } from './orders.js';
import { processOrderRefund } from '../services/order-refunds.js';
import { sendCourseCompletion,sendOrderConfirmation } from '../services/email.js';
import { sendCartReminder } from '../services/store-cart-reminders.js';

export const durableJobHandlers={
  send_store_cart_reminder: sendCartReminder,
  process_paid_order:({order_id})=>processPaidOrder(order_id),
  process_order_refund:({refund_id})=>processOrderRefund(refund_id),
  send_order_confirmation:({email,name,order_id,total,items})=>sendOrderConfirmation(email,name,order_id,total,items),
  send_course_completion:({email,name,course_title,certificate_number,certificate_url})=>sendCourseCompletion(email,name,course_title,certificate_number,certificate_url),
};
