import { config } from '../config.js';
import { HttpError } from '../lib/http-error.js';
import { prisma } from '../lib/prisma.js';

const entities = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const escape = (value) => String(value ?? '').replace(/[&<>"']/g, (character) => entities[character]);
const date = (value) => value ? new Date(value).toISOString().slice(0, 10) : '';

export async function renderOrderDocument(userId, id) {
  const [order] = await prisma.$queryRawUnsafe(
    `SELECT o.*, (SELECT occurred_at FROM order_fulfillment_events
       WHERE order_id=o.id AND kind='paid') paid_at
     FROM orders o WHERE o.id=$1::uuid AND o.user_id=$2::uuid`, id, userId,
  );
  if (!order) throw new HttpError(404, 'Order not found');
  const items = await prisma.$queryRawUnsafe(
    `SELECT product_name,variant_title,sku,quantity,unit_price,total_price,discount_amount
     FROM order_items WHERE order_id=$1::uuid ORDER BY id`, id,
  );
  const paid = order.payment_status === 'completed' || order.payment_status === 'refunded';
  const awaiting = ['pending', 'payment_pending'].includes(order.status) && order.payment_status === 'pending';
  const title = paid ? 'Payment receipt' : awaiting ? 'Order invoice' : 'Order summary';
  const currency = order.payment_currency ?? config.PAYMENT_CURRENCY;
  const amount = (value) => escape(`${currency} ${Number(value ?? 0).toFixed(2)}`);
  const rows = items.map((item) => `<tr><td>${escape(item.product_name)}
    ${item.variant_title ? '<br>' + escape(item.variant_title) : ''} ${escape(item.sku)}</td>
    <td>${escape(item.quantity)}</td><td>${amount(item.unit_price)}</td>
    <td>${amount(item.discount_amount)}</td><td>${amount(item.total_price)}</td></tr>`).join('');
  const html = `<!doctype html><html lang="en"><meta charset="utf-8"><title>${title} | NeuroGibs Lab</title>
    <style>body{font:16px/1.5 system-ui,sans-serif;max-width:52rem;margin:3rem auto;padding:0 1.5rem}
    table{width:100%;border-collapse:collapse}th,td{text-align:left;padding:.5rem;border-bottom:1px solid #aaa}
    @media print{body{margin:0;padding:0}}</style><body>
    <header><p>NeuroGibs Lab</p><h1>${title}</h1></header>
    <dl><dt>Order number</dt><dd>${escape(id)}</dd><dt>Order date (UTC)</dt><dd>${date(order.created_at)}</dd>
    ${order.paid_at ? `<dt>Payment date (UTC)</dt><dd>${date(order.paid_at)}</dd>` : ''}
    <dt>Payment status</dt><dd>${escape(order.payment_status)}</dd>
    <dt>Billed to</dt><dd>${escape(order.billing_name)}<br>${escape(order.billing_email)}</dd></dl>
    <table><thead><tr><th scope="col">Item</th><th scope="col">Quantity</th><th scope="col">Unit price</th>
    <th scope="col">Discount</th><th scope="col">Line total</th></tr></thead><tbody>${rows}</tbody></table>
    <dl><dt>Subtotal</dt><dd>${amount(order.subtotal)}</dd><dt>Discount</dt><dd>${amount(order.discount_amount)}</dd>
    <dt>Shipping</dt><dd>${amount(order.shipping_amount)}</dd><dt>Tax</dt><dd>${amount(order.tax)}</dd>
    ${Number(order.gift_card_amount)>0 ? `<dt>Gift card applied</dt><dd>${amount(order.gift_card_amount)}</dd>` : ''}
    <dt>Order total after credits</dt><dd>${amount(order.total)}</dd></dl>
    </body></html>`;
  return { html, filename: `gtech-order-${id}.html` };
}
