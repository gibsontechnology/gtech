import { randomUUID } from 'node:crypto';
import { config } from '../config.js';
import { HttpError } from '../lib/http-error.js';
import { prisma } from '../lib/prisma.js';
import { calculateCart, readCart } from './store-cart.js';
import { cents, money } from './store-shipping.js';

export function discountCents(promotion, subtotal) {
  const value = cents(promotion.discount_value);
  const discount = promotion.discount_type === 'percent'
    ? Number((BigInt(subtotal) * BigInt(value) + 5_000n) / 10_000n) : value;
  return Math.min(subtotal, discount);
}

export async function promotionPricing(db, { userId, subtotal, units = 0, items = [], code = null, lock = false }) {
  const campaigns = await db.$queryRawUnsafe(
    `SELECT id,name,code,discount_type,discount_value,max_uses,max_uses_per_customer,required_products
     FROM store_promotions WHERE code IS NOT DISTINCT FROM $1::text AND is_active
       AND (starts_at IS NULL OR starts_at<=statement_timestamp()) AND (ends_at IS NULL OR ends_at>statement_timestamp())
       AND minimum_subtotal<=$2::numeric AND (minimum_units IS NULL OR minimum_units<=$3)
       ORDER BY id ${lock ? 'FOR UPDATE' : ''}`, code, money(subtotal), units,
  );
  const limited = campaigns.filter((item) => item.max_uses !== null || item.max_uses_per_customer !== null);
  const usage = limited.length ? await db.$queryRawUnsafe(
    `SELECT promotion_id,COUNT(*)::int total,COUNT(*) FILTER(WHERE user_id=$1::uuid)::int customer
     FROM orders WHERE status<>'cancelled' AND promotion_id=ANY($2::uuid[]) GROUP BY promotion_id`,
    userId, limited.map(({ id }) => id),
  ) : [];
  const counts = new Map(usage.map((row) => [row.promotion_id, row]));
  const quantities = new Map();
  for (const item of items) {
    if (!item.product_id) continue;
    quantities.set(item.product_id, (quantities.get(item.product_id) ?? 0) + item.quantity);
  }
  let promotion = null;
  let discount = 0;
  for (const candidate of campaigns) {
    if (candidate.required_products?.some(product => (quantities.get(product.product_id) ?? 0) < product.quantity)) continue;
    const used = counts.get(candidate.id);
    if ((candidate.max_uses !== null && (used?.total ?? 0) >= candidate.max_uses) ||
        (candidate.max_uses_per_customer !== null && (used?.customer ?? 0) >= candidate.max_uses_per_customer)) continue;
    const savings = discountCents(candidate, subtotal);
    if (savings <= discount) continue;
    promotion = { id: candidate.id, name: candidate.name, code: candidate.code };
    discount = savings;
  }
  if (code && !promotion) throw new HttpError(409, 'This coupon is unavailable for your cart.');
  return { promotion, subtotal, discount, tax: Math.round((subtotal - discount) * config.TAX_RATE) };
}

export async function quoteStorePromotion(userId, code) {
  const items = await readCart(prisma, userId);
  const { subtotal } = calculateCart(items);
  const units = items.reduce((sum,item) => sum + item.quantity, 0);
  const result = await promotionPricing(prisma, { userId, subtotal, units, items, code });
  return {
    promotion: result.promotion, subtotal: money(result.subtotal), discount: money(result.discount),
    tax: money(result.tax), total: money(result.subtotal - result.discount + result.tax),
  };
}

export async function listStorePromotions() {
  return prisma.$queryRawUnsafe(
    `SELECT p.*, (SELECT COUNT(*)::int FROM orders o WHERE o.promotion_id=p.id AND o.status<>'cancelled') uses
     FROM store_promotions p ORDER BY p.updated_at DESC,p.id`,
  );
}

export async function saveStorePromotion(body, id = null) {
  const { name, code, discount_type, discount_value, minimum_subtotal, minimum_units = null, required_products = [], starts_at, ends_at,
    max_uses, max_uses_per_customer, is_active } = body;
  if (required_products.length) {
    const [{ count }] = await prisma.$queryRawUnsafe('SELECT COUNT(*)::int count FROM products WHERE id=ANY($1::uuid[])',
      required_products.map(product => product.product_id),
    );
    if (count !== required_products.length) throw new HttpError(422, 'Select different products that exist in the catalog.');
  }
  try {
    const [row] = await prisma.$queryRawUnsafe(id
      ? `UPDATE store_promotions SET name=$1,code=$2,discount_type=$3,discount_value=$4::numeric,
         minimum_subtotal=$5::numeric,starts_at=$6::timestamptz,ends_at=$7::timestamptz,
         max_uses=$8,max_uses_per_customer=$9,is_active=$10,minimum_units=$12,required_products=$13::jsonb,
         updated_at=NOW() WHERE id=$11::uuid RETURNING *`
      : `INSERT INTO store_promotions(name,code,discount_type,discount_value,minimum_subtotal,starts_at,ends_at,
         max_uses,max_uses_per_customer,is_active,id,minimum_units,required_products)
         VALUES($1,$2,$3,$4::numeric,$5::numeric,$6::timestamptz,$7::timestamptz,$8,$9,$10,$11::uuid,$12,$13::jsonb) RETURNING *`,
    name, code, discount_type, discount_value, minimum_subtotal, starts_at, ends_at,
    max_uses, max_uses_per_customer, is_active, id ?? randomUUID(), minimum_units, JSON.stringify(required_products));
    if (!row) throw new HttpError(404, 'Promotion not found.');
    return row;
  } catch (error) {
    if (error.meta?.code === '23505') throw new HttpError(409, 'That coupon code already exists.');
    throw error;
  }
}
