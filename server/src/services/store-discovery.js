import { HttpError } from '../lib/http-error.js';
import { prisma } from '../lib/prisma.js';
import { publicStock, variantSummary } from './store-search.js';

const summary = `p.id,p.name,COALESCE(p.image_url,(p.image_urls::jsonb)->>0) image_url,
  COALESCE(v.start_price,p.discounted_price,p.price)::text price,
  (v.has_variants AND v.start_price IS NOT NULL) has_starting_price,${publicStock} in_stock`;

export async function relatedStoreProducts(productId) {
  // Return 404 for inactive or missing products without disclosing their attributes.
  const [result] = await prisma.$queryRawUnsafe(
    `SELECT COALESCE((SELECT jsonb_agg(to_jsonb(item)-'position' ORDER BY position) FROM (
       SELECT ${summary},ROW_NUMBER() OVER (ORDER BY
         ${publicStock} DESC, COALESCE(p.category_id=source.category_id,FALSE) DESC,
         COALESCE(LOWER(BTRIM(p.brand))=LOWER(NULLIF(BTRIM(source.brand),'')),FALSE) DESC,
         p.created_at DESC NULLS LAST,p.id
       ) position
       FROM products p ${variantSummary}
       WHERE p.is_active AND p.id<>source.id AND
         (p.category_id=source.category_id OR LOWER(BTRIM(p.brand))=LOWER(NULLIF(BTRIM(source.brand),'')))
       ORDER BY position LIMIT 4
     ) item),'[]'::jsonb) items
     FROM products source WHERE source.id=$1::uuid AND source.is_active`, productId,
  );
  if (!result) throw new HttpError(404, 'Product not found.');
  return result.items;
}

export function recentlyViewedProducts(userId) {
  return prisma.$queryRawUnsafe(
    `SELECT ${summary} FROM store_product_views seen
     JOIN products p ON p.id=seen.product_id ${variantSummary}
     WHERE seen.user_id=$1::uuid AND p.is_active AND seen.viewed_at>NOW()-INTERVAL '30 days'
     ORDER BY seen.viewed_at DESC,seen.product_id LIMIT 8`, userId,
  );
}

export function guestViewedProducts(ids) {
  return prisma.$queryRawUnsafe(
    `SELECT ${summary} FROM UNNEST($1::uuid[]) WITH ORDINALITY seen(product_id,position)
     JOIN products p ON p.id=seen.product_id ${variantSummary}
     WHERE p.is_active ORDER BY seen.position LIMIT 8`, ids,
  );
}

function lockHistory(tx, userId) {
  return tx.$queryRawUnsafe('SELECT pg_advisory_xact_lock(hashtextextended($1,0))::text', `store-views:${userId}`);
}

export function recordStoreProductView(userId, productId) {
  return prisma.$transaction(async (tx) => {
    await lockHistory(tx, userId);
    const count = await tx.$executeRawUnsafe(
      `INSERT INTO store_product_views (user_id,product_id,viewed_at)
       SELECT $1::uuid,p.id,clock_timestamp() FROM products p WHERE p.id=$2::uuid AND p.is_active
       ON CONFLICT(user_id,product_id) DO UPDATE SET viewed_at=EXCLUDED.viewed_at`, userId, productId,
    );
    if (!count) throw new HttpError(404, 'Product not found.');
    await tx.$executeRawUnsafe(
      `DELETE FROM store_product_views WHERE user_id=$1::uuid AND product_id IN (
         SELECT product_id FROM store_product_views WHERE user_id=$1::uuid
         ORDER BY viewed_at DESC,product_id OFFSET 20
       )`, userId,
    );
  });
}

export function clearStoreProductViews(userId) {
  return prisma.$transaction(async (tx) => {
    await lockHistory(tx, userId);
    await tx.$executeRawUnsafe('DELETE FROM store_product_views WHERE user_id=$1::uuid', userId);
  });
}

export function pruneStoreProductViews() {
  return prisma.$executeRawUnsafe(
    "DELETE FROM store_product_views WHERE viewed_at<=NOW()-INTERVAL '30 days'",
  );
}
