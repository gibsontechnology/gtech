import { randomUUID } from 'node:crypto';
import { HttpError } from '../lib/http-error.js';
import { prisma } from '../lib/prisma.js';
import { cents, money } from './store-shipping.js';

export function variantOut(variant) {
  return { ...variant, price: variant.price == null ? null : money(cents(variant.price)) };
}

export async function listProductVariants(productId, { includeInactive = false } = {}) {
  const rows = await prisma.$queryRawUnsafe(
    `SELECT v.id,v.sku,v.title,v.price,v.stock_quantity,v.is_active,v.revision
     FROM product_variants v WHERE v.product_id=$1::uuid AND ($2::boolean OR v.is_active)
     ORDER BY v.created_at,v.id`, productId, includeInactive,
  );
  return rows.map(variantOut);
}

export async function saveProductVariant(productId, variant, variantId) {
  return prisma.$transaction(async (tx) => {
    const [product] = await tx.$queryRawUnsafe('SELECT id FROM products WHERE id=$1::uuid FOR UPDATE', productId);
    if (!product) throw new HttpError(404, 'Product not found.');
    const { sku, title, price, stock_quantity, is_active, revision } = variant;
    const args = [productId, sku, title, price == null ? null : money(cents(price)), stock_quantity, is_active, variantId ?? randomUUID()];
    try {
      const [row] = await tx.$queryRawUnsafe(variantId
        ? `UPDATE product_variants SET sku=$2,title=$3,price=$4::numeric,stock_quantity=$5,is_active=$6,
           revision=revision+1,updated_at=NOW() WHERE product_id=$1::uuid AND id=$7::uuid AND revision=$8
           RETURNING id,sku,title,price,stock_quantity,is_active,revision`
        : `INSERT INTO product_variants(product_id,sku,title,price,stock_quantity,is_active,id)
           VALUES($1::uuid,$2,$3,$4::numeric,$5,$6,$7::uuid) RETURNING id,sku,title,price,stock_quantity,is_active,revision`,
      ...(variantId ? [...args, revision] : args));
      if (!row) throw new HttpError(409, 'This variant changed. Reload the stock count and try again.');
      return variantOut(row);
    } catch (error) {
      if (error.meta?.code === '23505') throw new HttpError(409, 'This variant SKU is already in use.');
      throw error;
    }
  });
}
