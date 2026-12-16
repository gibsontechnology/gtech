import { randomUUID } from 'node:crypto';
import { HttpError } from '../lib/http-error.js';
import { prisma } from '../lib/prisma.js';
import { assertPurchasable, cartLineKey, groupCartLines, lockCart, readCart, variantFields } from './store-cart.js';

export function listWishlist(userId) {
  return prisma.$queryRawUnsafe(
    `SELECT p.id,p.name,p.is_active AS available FROM store_wishlist_items w JOIN products p ON p.id=w.product_id
     WHERE w.user_id=$1::uuid ORDER BY w.created_at DESC,w.product_id`, userId,
  );
}

export async function wishlistIncludes(userId, productId) {
  const [row] = await prisma.$queryRawUnsafe(
    'SELECT EXISTS(SELECT 1 FROM store_wishlist_items WHERE user_id=$1::uuid AND product_id=$2::uuid) saved',
    userId, productId,
  );
  return row.saved;
}

export function saveWishlistProduct(userId, productId) {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRawUnsafe('SELECT pg_advisory_xact_lock(hashtextextended($1,0))::text', `store-wishlist:${userId}`);
    if (await tx.$executeRawUnsafe(
      `INSERT INTO store_wishlist_items(user_id,product_id)
       SELECT $1::uuid,p.id FROM products p WHERE p.id=$2::uuid AND p.is_active
         AND (SELECT COUNT(*) FROM store_wishlist_items WHERE user_id=$1::uuid)<200
       ON CONFLICT DO NOTHING`, userId, productId,
    )) return;
    const [state] = await tx.$queryRawUnsafe(
      `SELECT is_active,EXISTS(SELECT 1 FROM store_wishlist_items WHERE user_id=$1::uuid AND product_id=p.id) saved
       FROM products p WHERE p.id=$2::uuid`, userId, productId,
    );
    if (state?.saved) return;
    if (!state?.is_active) throw new HttpError(404, 'Product is unavailable.');
    throw new HttpError(409, 'Your wishlist is full.');
  });
}

export async function removeWishlistProduct(userId, productId) {
  await prisma.$executeRawUnsafe(
    'DELETE FROM store_wishlist_items WHERE user_id=$1::uuid AND product_id=$2::uuid', userId, productId,
  );
}

export function listSavedCarts(userId) {
  return prisma.$queryRawUnsafe(
    'SELECT id,name,items,created_at FROM store_saved_carts WHERE user_id=$1::uuid ORDER BY created_at DESC,id', userId,
  );
}

export function saveCurrentCart(userId, { id, name }) {
  return prisma.$transaction(async (tx) => {
    await lockCart(tx, userId);
    const [existing] = await tx.$queryRawUnsafe(
      'SELECT id,name,items,created_at FROM store_saved_carts WHERE id=$1::uuid AND user_id=$2::uuid', id, userId,
    );
    if (existing) {
      if (existing.name !== name) throw new HttpError(409, 'This save request is already in use.');
      return existing;
    }

    const rows = groupCartLines(await readCart(tx, userId));
    if (!rows.length) throw new HttpError(409, 'Add an item before saving this cart.');
    if (rows.length > 100) throw new HttpError(409, 'Saved carts support up to 100 product selections.');
    const items = rows.map(({ product_id, variant_id, name: product_name, variant_title, variant_sku, sku, quantity }) => ({
      product_id, variant_id, product_name, variant_title, sku: variant_sku ?? sku, quantity,
    }));
    const [saved] = await tx.$queryRawUnsafe(
      `INSERT INTO store_saved_carts(id,user_id,name,items)
       SELECT $1::uuid,$2::uuid,$3,$4::jsonb
       WHERE (SELECT COUNT(*) FROM store_saved_carts WHERE user_id=$2::uuid)<20
       ON CONFLICT DO NOTHING RETURNING id,name,items,created_at`, id, userId, name, JSON.stringify(items),
    );
    if (!saved) throw new HttpError(409, 'This cart could not be saved. You can keep up to 20 saved carts.');
    return saved;
  });
}

export function restoreSavedCart(userId, id) {
  return prisma.$transaction(async (tx) => {
    await lockCart(tx, userId);
    const [saved] = await tx.$queryRawUnsafe(
      'SELECT items FROM store_saved_carts WHERE id=$1::uuid AND user_id=$2::uuid', id, userId,
    );
    if (!saved) throw new HttpError(404, 'Saved cart not found.');
    return mergeCartItems(tx, userId, saved.items);
  });
}

export function restoreOrderCart(userId, id) {
  return prisma.$transaction(async (tx) => {
    await lockCart(tx, userId);
    const [order] = await tx.$queryRawUnsafe(
      'SELECT status FROM orders WHERE id=$1::uuid AND user_id=$2::uuid FOR UPDATE', id, userId,
    );
    if (!order) throw new HttpError(404, 'Order not found.');
    if (['pending', 'payment_pending'].includes(order.status)) {
      throw new HttpError(409, 'This order is still awaiting payment.');
    }
    const items = await tx.$queryRawUnsafe(
      `SELECT oi.product_id, oi.variant_id, oi.product_name, oi.variant_title, oi.sku, SUM(oi.quantity)::int quantity,
         (oi.product_id IS NOT NULL AND (oi.variant_id IS NOT NULL OR NOT EXISTS (
           SELECT 1 FROM product_variants v WHERE v.product_id=oi.product_id
         ))) restorable
       FROM order_items oi WHERE oi.order_id=$1::uuid
       GROUP BY oi.product_id,oi.variant_id,oi.product_name,oi.variant_title,oi.sku`, id,
    );
    const result = await mergeCartItems(tx, userId, items.filter((item) => item.restorable));
    result.skipped.push(...items.filter((item) => !item.restorable));
    return result;
  });
}

async function mergeCartItems(tx, userId, items) {
    await tx.$queryRawUnsafe(
      `SELECT p.id FROM products p
       JOIN (SELECT DISTINCT product_id FROM jsonb_to_recordset($1::jsonb) AS selected(product_id uuid)) s
       ON s.product_id=p.id ORDER BY p.id FOR UPDATE OF p`, JSON.stringify(items),
    );
    const products = await tx.$queryRawUnsafe(
      `SELECT s.product_id,s.variant_id,p.name,p.is_active,p.in_stock,p.stock_quantity,${variantFields}
       FROM jsonb_to_recordset($1::jsonb) AS s(product_id uuid,variant_id uuid)
       LEFT JOIN products p ON p.id=s.product_id
       LEFT JOIN product_variants v ON v.product_id=s.product_id AND v.id=s.variant_id`, JSON.stringify(items),
    );
    const byKey = new Map(products.map((row) => [cartLineKey(row), row]));
    const current = new Map(groupCartLines(await readCart(tx, userId)).map((row) => [cartLineKey(row), row]));
    const skipped = [];
    let restored = 0;
    for (const item of items) {
      const key = cartLineKey(item);
      const inCart = current.get(key);
      const target = Math.max(item.quantity, inCart?.quantity ?? 0);
      try {
        const product = byKey.get(key);
        if (!product) throw new HttpError(404, 'Product is unavailable.');
        assertPurchasable(product, target);
      } catch (error) {
        if (!(error instanceof HttpError)) throw error;
        skipped.push(item);
        continue;
      }
      if (target === inCart?.quantity) continue;
      const additional = target - (inCart?.quantity ?? 0);
      if (inCart) {
        await tx.$executeRawUnsafe(
          'UPDATE cart_items SET quantity=quantity+$1,updated_at=NOW() WHERE id=$2::uuid', additional, inCart.cart_id,
        );
      } else {
        await tx.$executeRawUnsafe(
          `INSERT INTO cart_items(id,user_id,product_id,variant_id,quantity,created_at,updated_at)
           VALUES($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5,NOW(),NOW())`,
          randomUUID(), userId, item.product_id, item.variant_id, target,
        );
      }
      restored++;
    }
    return { rows: await readCart(tx, userId), skipped, restored };
}

export async function removeSavedCart(userId, id) {
  await prisma.$transaction(async (tx) => {
    await lockCart(tx, userId);
    const deleted = await tx.$executeRawUnsafe(
      'DELETE FROM store_saved_carts WHERE id=$1::uuid AND user_id=$2::uuid', id, userId,
    );
    if (!deleted) throw new HttpError(404, 'Saved cart not found.');
  });
}
