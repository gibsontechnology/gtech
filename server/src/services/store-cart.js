import { randomUUID } from 'node:crypto';
import { config } from '../config.js';
import { HttpError } from '../lib/http-error.js';
import { prisma } from '../lib/prisma.js';
import { cents, money } from './store-shipping.js';

export function unitPrice(item) {
  return cents(item.variant_price ?? item.discounted_price ?? item.price);
}

export function calculateCart(items) {
  const subtotal = items.reduce((sum, item) => sum + unitPrice(item) * item.quantity, 0);
  const tax = Math.round(subtotal * config.TAX_RATE);
  return { subtotal, tax };
}

export function assertPurchasable(item, quantity) {
  if (!item.variant_id && item.has_variants) throw new HttpError(409, 'Choose a product option before buying.');
  const available = item.variant_id ? item.variant_active : item.in_stock;
  const stock = item.variant_id ? item.variant_stock : item.stock_quantity;
  if (!item.is_active || !available || stock == null || stock < quantity || quantity > 1000) {
    throw new HttpError(409, `${item.product_name ?? item.name} does not have enough stock.`);
  }
}

export const variantFields = `v.sku variant_sku,v.title variant_title,v.price variant_price,
  v.stock_quantity variant_stock,v.is_active variant_active,
  EXISTS(SELECT 1 FROM product_variants variants WHERE variants.product_id=p.id) has_variants`;

export function lockCart(tx, userId) {
  return tx.$queryRawUnsafe('SELECT pg_advisory_xact_lock(hashtextextended($1,0))::text', `store-cart:${userId}`);
}

export function readCart(db, userId) {
  return db.$queryRawUnsafe(
    `SELECT p.*,p.id product_id,ci.id cart_id,ci.quantity,ci.variant_id,c.name category_name,
       c.slug category_slug,c.description category_description,${variantFields}
     FROM cart_items ci JOIN products p ON p.id=ci.product_id
     LEFT JOIN categories c ON c.id=p.category_id
     LEFT JOIN product_variants v ON v.id=ci.variant_id AND v.product_id=p.id
     WHERE ci.user_id=$1::uuid ORDER BY p.id,ci.variant_id,ci.id`, userId,
  );
}

export function cartResponse(rows, productOut) {
  const { subtotal, tax } = calculateCart(rows);
  return {
    currency: config.PAYMENT_CURRENCY,
    items: rows.map((row) => {
      let available = true;
      try { assertPurchasable(row, row.quantity); }
      catch (error) {
        if (!(error instanceof HttpError)) throw error;
        available = false;
      }
      return {
        id: row.cart_id, product_id: row.id, product: productOut(row), quantity: row.quantity,
        variant_id: row.variant_id, variant_title: row.variant_title, sku: row.variant_sku ?? row.sku,
        unit_price: money(unitPrice(row)), available,
      };
    }),
    subtotal: money(subtotal), tax: money(tax), total: money(subtotal + tax),
  };
}

export function cartLineKey(row) {
  return `${row.product_id}:${row.variant_id ?? ''}`;
}

export function groupCartLines(rows) {
  const lines = new Map();
  for (const row of rows) {
    const key = cartLineKey(row);
    const existing = lines.get(key);
    if (existing) existing.quantity += row.quantity;
    else lines.set(key, { ...row });
  }
  return [...lines.values()];
}

export function addToStoreCart(userId, { product_id, variant_id = null, quantity }) {
  return prisma.$transaction(async (tx) => {
    await lockCart(tx, userId);
    const [product] = await tx.$queryRawUnsafe(
      `SELECT p.id,p.name,p.is_active,p.in_stock,p.stock_quantity,v.id variant_id,${variantFields}
       FROM products p LEFT JOIN product_variants v ON v.id=$2::uuid AND v.product_id=p.id
       WHERE p.id=$1::uuid`, product_id, variant_id,
    );
    if (!product || !product.is_active || (variant_id && !product.variant_id)) {
      throw new HttpError(404, 'Product or option not found.');
    }
    const existing = await tx.$queryRawUnsafe(
      `SELECT id,quantity FROM cart_items WHERE user_id=$1::uuid AND product_id=$2::uuid
       AND variant_id IS NOT DISTINCT FROM $3::uuid ORDER BY id`, userId, product_id, variant_id,
    );
    const desired = existing.reduce((sum, line) => sum + line.quantity, quantity);
    assertPurchasable(product, desired);
    if (existing.length) {
      await tx.$executeRawUnsafe('UPDATE cart_items SET quantity=$1,updated_at=NOW() WHERE id=$2::uuid', desired, existing[0].id);
      for (const duplicate of existing.slice(1)) {
        await tx.$executeRawUnsafe('DELETE FROM cart_items WHERE id=$1::uuid', duplicate.id);
      }
    } else {
      await tx.$executeRawUnsafe(
        `INSERT INTO cart_items(id,user_id,product_id,variant_id,quantity,created_at,updated_at)
         VALUES($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5,NOW(),NOW())`, randomUUID(), userId, product_id, variant_id, desired,
      );
    }
    return readCart(tx, userId);
  });
}

export function updateStoreCart(userId, id, quantity) {
  return prisma.$transaction(async (tx) => {
    await lockCart(tx, userId);
    const rows = await readCart(tx, userId);
    const item = rows.find((row) => row.cart_id === id);
    if (!item) throw new HttpError(404, 'Cart item not found.');
    const duplicates = rows.filter((row) => row.cart_id !== id && row.id === item.id && row.variant_id === item.variant_id);
    assertPurchasable(item, duplicates.reduce((sum, row) => sum + row.quantity, quantity));
    await tx.$executeRawUnsafe('UPDATE cart_items SET quantity=$1,updated_at=NOW() WHERE id=$2::uuid', quantity, id);
    item.quantity = quantity;
    return rows;
  });
}

export function removeFromStoreCart(userId, id = null) {
  return prisma.$transaction(async (tx) => {
    await lockCart(tx, userId);
    const deleted = await tx.$executeRawUnsafe(
      'DELETE FROM cart_items WHERE user_id=$1::uuid AND ($2::uuid IS NULL OR id=$2::uuid)', userId, id,
    );
    if (id && !deleted) throw new HttpError(404, 'Cart item not found.');
    return id ? readCart(tx, userId) : [];
  });
}
