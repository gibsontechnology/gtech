import { randomUUID } from 'node:crypto';
import { HttpError } from '../lib/http-error.js';
import { prisma } from '../lib/prisma.js';
import { enqueueDurable } from '../jobs/durable.js';
import { assertPurchasable, calculateCart, groupCartLines, lockCart, readCart, unitPrice } from './store-cart.js';
import { cents, money, resolveShipping } from './store-shipping.js';
import { recordOrderEvent } from './order-fulfillment.js';
import { config } from '../config.js';
import { promotionPricing } from './store-promotions.js';
import { snapshotOrderDownloads } from './store-downloads.js';
import { giftCardCredit, reserveGiftCard } from './store-gift-cards.js';
import { assertStorePaymentCurrency } from './store-currency.js';
import { assertCheckoutVelocity, flagOrderForReview } from './store-payment-controls.js';

async function restoreInventory(tx,orderId){
  const items=await tx.$queryRawUnsafe(
    `SELECT product_id,variant_id,SUM(quantity)::int quantity FROM order_items
     WHERE order_id=$1::uuid AND product_id IS NOT NULL GROUP BY product_id,variant_id ORDER BY product_id,variant_id`,orderId,
  );
  // Use the same product lock order as checkout and variant editing.
  await tx.$queryRawUnsafe(
    `SELECT p.id FROM products p WHERE p.id IN (SELECT product_id FROM order_items WHERE order_id=$1::uuid)
     ORDER BY p.id FOR UPDATE`, orderId,
  );
  for(const item of items){
    const productId = String(item.product_id);
    const variantId = item.variant_id ?? null;
    const [stock] = variantId ? await tx.$queryRawUnsafe(
      `UPDATE product_variants SET stock_quantity=stock_quantity+$1,revision=revision+1,updated_at=NOW()
       WHERE product_id=$2::uuid AND id=$3::uuid RETURNING stock_quantity`, item.quantity, productId, variantId,
    ) : await tx.$queryRawUnsafe(
      'UPDATE products SET stock_quantity=stock_quantity+$1,in_stock=TRUE,updated_at=NOW() WHERE id=$2::uuid RETURNING stock_quantity', item.quantity, productId,
    );
    if (!stock) throw new Error('Missing inventory record for order ' + orderId);
    await recordMovement(tx, orderId, productId, variantId, 'released', item.quantity, stock.stock_quantity);
  }
}

async function recordMovement(tx, orderId, productId, variantId, kind, quantityDelta, stockAfter) {
  await tx.$executeRawUnsafe(
    `INSERT INTO order_inventory_movements(id,order_id,product_id,variant_id,kind,quantity_delta,stock_after)
     VALUES($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5,$6,$7)`,
    randomUUID(), orderId, productId, variantId, kind, quantityDelta, stockAfter,
  );
}

export async function cancelUnpaidOrder(orderId, actorId, { ownerOnly = false } = {}) {
  return prisma.$transaction(async (tx) => {
    const [order] = await tx.$queryRawUnsafe('SELECT * FROM orders WHERE id=$1::uuid FOR UPDATE', orderId);
    if (!order || (ownerOnly && String(order.user_id) !== actorId)) throw new HttpError(404, 'Order not found');
    if (order.status === 'cancelled') return order;
    if (!['pending', 'payment_pending'].includes(order.status) || order.payment_status !== 'pending') {
      throw new HttpError(409, 'Only unpaid orders can be cancelled');
    }
    if (order.payment_intent_id || order.payment_reference || order.payment_started_at) {
      throw new HttpError(409, 'A provider payment is in progress. Reconcile it before cancelling.');
    }
    const [cancelled] = await tx.$queryRawUnsafe(
      "UPDATE orders SET status='cancelled',updated_at=NOW() WHERE id=$1::uuid RETURNING *", orderId,
    );
    if (order.status === 'payment_pending') await restoreInventory(tx, orderId);
    const source = ownerOnly ? 'customer' : actorId ? 'staff' : 'system';
    await recordOrderEvent(tx, orderId, 'cancelled', { source, actorId });
    return cancelled;
  });
}

async function reserveInventory(tx, orderId, item) {
  const variantId = item.variant_id ?? null;
  const [stock] = variantId ? await tx.$queryRawUnsafe(
    `UPDATE product_variants SET stock_quantity=stock_quantity-$1,revision=revision+1,updated_at=NOW()
     WHERE product_id=$2::uuid AND id=$3::uuid AND is_active AND stock_quantity >= $1 RETURNING stock_quantity`,
    item.quantity, item.product_id, variantId,
  ) : await tx.$queryRawUnsafe(
    `UPDATE products SET stock_quantity=stock_quantity-$1,in_stock=(stock_quantity-$1)>0,updated_at=NOW()
     WHERE id=$2::uuid AND is_active AND in_stock AND stock_quantity >= $1 RETURNING stock_quantity`,
    item.quantity, item.product_id,
  );
  if (!stock) throw new HttpError(409, `${item.name} is no longer available in the requested quantity.`);
  await recordMovement(tx, orderId, item.product_id, variantId, 'reserved', -item.quantity, stock.stock_quantity);
}

export function createOrderFromCart({
  userId, paymentProvider, billingEmail, billingName, phoneNumber, shippingAddress, shippingSelection, couponCode, expectedPricing,
  giftCardCode, expectedGiftCredit,
}) {
  return prisma.$transaction(async (tx) => {
    await lockCart(tx, userId);
    await assertCheckoutVelocity(tx,userId);
    await tx.$queryRawUnsafe(
      `SELECT p.id FROM products p WHERE p.id IN (SELECT product_id FROM cart_items WHERE user_id=$1::uuid)
       ORDER BY p.id FOR UPDATE`, userId,
    );
    // Read after the locks so concurrent variant edits and reservations are visible.
    const cart = await readCart(tx, userId);
    if (!cart.length) throw new HttpError(400, 'Cart is empty.');
    const items = groupCartLines(cart);
    for (const item of items) assertPurchasable(item, item.quantity);

    const { subtotal } = calculateCart(items);
    const units = items.reduce((sum,item) => sum + item.quantity, 0);
    const { promotion, discount, tax } = await promotionPricing(tx, { userId, subtotal, units, items, code: couponCode, lock: true });
    if (expectedPricing && (cents(expectedPricing.subtotal) !== subtotal || cents(expectedPricing.discount) !== discount ||
        cents(expectedPricing.tax) !== tax || (promotion?.id ?? null) !== expectedPricing.promotion_id)) {
      throw new HttpError(409, 'Checkout pricing changed. Refresh pricing and review the updated total.');
    }
    const { shippingAmount, shippingMethod } = await resolveShipping(tx, shippingAddress, shippingSelection);
    const orderId = randomUUID();
    const due = subtotal - discount + tax + shippingAmount;
    const credit = await giftCardCredit(tx,giftCardCode,due,true,userId);
    if (credit && cents(expectedGiftCredit) !== credit.applied) {
      throw new HttpError(409,'Gift card balance or order total changed. Review the payment amount and retry.');
    }
    const total = due - (credit?.applied ?? 0);
    if(total>0) assertStorePaymentCurrency(paymentProvider,config.PAYMENT_CURRENCY);
    await tx.$executeRawUnsafe(
      `INSERT INTO orders(id,user_id,status,subtotal,tax,total,payment_provider,payment_status,billing_email,billing_name,
       phone_number,shipping_address,shipping_amount,shipping_method,created_at,updated_at,payment_currency,
       promotion_id,promotion,discount_amount)
       VALUES($1::uuid,$2::uuid,'payment_pending',$3::numeric,$4::numeric,$5::numeric,$6::text::paymentprovider,
         'pending',$7,$8,$9,$10::jsonb,$11::numeric,$12::jsonb,NOW(),NOW(),$13,$14::uuid,$15::jsonb,$16::numeric)`,
      orderId, userId, money(subtotal), money(tax), money(total), total ? paymentProvider : null,
      billingEmail, billingName, phoneNumber ?? null, JSON.stringify(shippingAddress), money(shippingAmount),
      shippingMethod ? JSON.stringify(shippingMethod) : null,
      config.PAYMENT_CURRENCY, promotion?.id ?? null, promotion ? JSON.stringify(promotion) : null, money(discount),
    );
    await reserveGiftCard(tx,orderId,credit);
    await flagOrderForReview(tx,orderId,total,credit?.applied ?? 0);
    await recordOrderEvent(tx, orderId, 'placed', { source: 'customer', actorId: userId });
    let priced = 0;
    let allocated = 0;
    for (const item of items) {
      await reserveInventory(tx, orderId, item);
      const unit = unitPrice(item);
      priced += unit * item.quantity;
      const nextAllocation = discount ? Number((BigInt(priced) * BigInt(discount)) / BigInt(subtotal)) : 0;
      const lineDiscount = nextAllocation - allocated;
      allocated = nextAllocation;
      await tx.$executeRawUnsafe(
        `INSERT INTO order_items(id,order_id,product_id,quantity,unit_price,total_price,product_name,variant_id,variant_title,sku,discount_amount)
         VALUES($1::uuid,$2::uuid,$3::uuid,$4,$5::numeric,$6::numeric,$7,$8::uuid,$9,$10,$11::numeric)`,
        randomUUID(), orderId, item.product_id, item.quantity, money(unit), money(unit * item.quantity), item.name,
        item.variant_id ?? null, item.variant_title ?? null, item.variant_sku ?? item.sku ?? null, money(lineDiscount),
      );
    }
    await snapshotOrderDownloads(tx, orderId);
    await tx.$executeRawUnsafe('DELETE FROM cart_items WHERE user_id=$1::uuid', userId);
    if (total === 0) {
      await tx.$executeRawUnsafe("UPDATE orders SET status='paid',payment_status='completed' WHERE id=$1::uuid", orderId);
      await enqueueFulfillment(tx, { id: orderId }, 'system');
    }
    return (await tx.$queryRawUnsafe('SELECT * FROM orders WHERE id=$1::uuid', orderId))[0];
  });
}

async function enqueueFulfillment(tx, order, source = 'payment') {
  const orderId = String(order.id);
  await recordOrderEvent(tx, orderId, 'paid', { source });
  await enqueueDurable('process_paid_order', { order_id: orderId }, { db: tx, maxAttempts: 5 });
}

export async function markStripeOrderPaid(paymentIntentId, intent) {
  return prisma.$transaction(async (tx) => {
    const [order] = await tx.$queryRawUnsafe(
      `UPDATE orders SET payment_status='completed',status='paid',updated_at=NOW()
       WHERE payment_intent_id=$1 AND payment_status='pending' AND status='payment_pending'
       AND ($2::uuid IS NULL OR id=$2::uuid AND total*100=$3::numeric AND COALESCE(payment_currency,$5)=$4)
       RETURNING id`, paymentIntentId, intent?.metadata?.order_id ?? null, intent?.amount_received ?? null,
      intent?.currency?.toUpperCase() ?? null, config.PAYMENT_CURRENCY,
    );
    if (order) await enqueueFulfillment(tx, order);
    return order ?? null;
  });
}

export function recordStripePaymentFailure(paymentIntentId) {
  return prisma.$executeRawUnsafe(
    `INSERT INTO order_fulfillment_events(order_id,kind,source)
     SELECT id,'payment_failed','payment' FROM orders WHERE payment_intent_id=$1 AND status='payment_pending'
     ON CONFLICT(order_id,kind) DO NOTHING`, paymentIntentId,
  );
}

export async function markReferenceOrderPaid(reference,userId=null){
  return prisma.$transaction(async(tx)=>{const rows=userId
    ?await tx.$queryRawUnsafe("UPDATE orders SET payment_status='completed',status='paid',updated_at=NOW() WHERE payment_reference=$1 AND user_id=$2::uuid AND payment_status='pending' AND status='payment_pending' RETURNING id",reference,userId)
    :await tx.$queryRawUnsafe("UPDATE orders SET payment_status='completed',status='paid',updated_at=NOW() WHERE payment_reference=$1 AND payment_status='pending' AND status='payment_pending' RETURNING id",reference);
  if(rows.length)await enqueueFulfillment(tx, rows[0]);return rows[0]??null;});
}

export async function failStripeOrder(paymentIntentId){
  return prisma.$transaction(async(tx)=>{
    const rows=await tx.$queryRawUnsafe("UPDATE orders SET payment_status='failed',status='cancelled',updated_at=NOW() WHERE payment_intent_id=$1 AND payment_status='pending' AND status='payment_pending' RETURNING id",paymentIntentId);
    if (rows.length) {
      const orderId = String(rows[0].id);
      await restoreInventory(tx, orderId);
      await recordOrderEvent(tx, orderId, 'payment_failed', { source: 'payment' });
    }
    return rows[0]??null;
  });
}

export async function cancelVerifiedUnpaidStoreOrder(orderId, provider, reference, actorId) {
  return prisma.$transaction(async (tx) => {
    const [closed] = await tx.$queryRawUnsafe(
      `UPDATE orders SET status='cancelled',payment_status='failed',updated_at=NOW()
       WHERE id=$1::uuid AND payment_provider::text=$2 AND payment_status='pending' AND status='payment_pending'
       AND CASE WHEN $2='stripe' THEN payment_intent_id=$3 ELSE payment_reference=$3 END RETURNING id`,
      orderId, provider, reference,
    );
    if (!closed) return false;
    await restoreInventory(tx, orderId);
    await recordOrderEvent(tx, orderId, 'cancelled', { source: 'staff', actorId });
    return true;
  });
}

export async function cancelExpiredOrders(){
  return prisma.$transaction(async(tx)=>{
    const rows=await tx.$queryRawUnsafe(`UPDATE orders SET status='cancelled',updated_at=NOW()
      WHERE status='payment_pending' AND payment_status='pending' AND created_at<NOW()-INTERVAL '24 hours'
      AND payment_intent_id IS NULL AND payment_reference IS NULL AND payment_started_at IS NULL RETURNING id`);
    for (const order of rows) {
      const orderId = String(order.id);
      await restoreInventory(tx, orderId);
      await recordOrderEvent(tx, orderId, 'expired', { source: 'system' });
    }
    return rows.length;
  });
}
