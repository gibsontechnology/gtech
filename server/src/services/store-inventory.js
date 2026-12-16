import { HttpError } from '../lib/http-error.js';
import { prisma } from '../lib/prisma.js';

export async function setStockAuditContext(tx, reason, actorId = '') {
  await tx.$queryRawUnsafe("SELECT set_config('gtech.stock_reason',$1,true),set_config('gtech.stock_actor',$2,true)", reason, actorId);
}

export async function getStockAudit(productId) {
  const balances = await prisma.$queryRawUnsafe(
    `WITH skus AS (
      SELECT id product_id,NULL::uuid variant_id,sku,name title,COALESCE(stock_quantity,0) current_stock
      FROM products WHERE id=$1::uuid
      UNION ALL SELECT product_id,id,sku,title,stock_quantity FROM product_variants WHERE product_id=$1::uuid
     ) SELECT skus.*,last.stock_after ledger_stock FROM skus LEFT JOIN LATERAL (
       SELECT a.stock_after FROM store_stock_audit a WHERE a.product_id=skus.product_id
       AND a.variant_id IS NOT DISTINCT FROM skus.variant_id ORDER BY id DESC LIMIT 1
     ) last ON true ORDER BY variant_id NULLS FIRST`, productId,
  );
  if (!balances.length) throw new HttpError(404, 'Product not found.');
  const movements = await prisma.$queryRawUnsafe(
    `SELECT id::text,variant_id,stock_before,stock_after,reason,actor_id,recorded_at
     FROM store_stock_audit WHERE product_id=$1::uuid ORDER BY id DESC LIMIT 100`, productId,
  );
  return { balances, movements };
}

export async function reconcileStoreStock(productId, actorId, { variant_id, current_stock, counted_stock, reason }) {
  return prisma.$transaction(async (tx) => {
    const [product] = await tx.$queryRawUnsafe(
      'SELECT stock_quantity,in_stock FROM products WHERE id=$1::uuid FOR UPDATE', productId,
    );
    if (!product) throw new HttpError(404, 'Product not found.');
    const [variant] = variant_id ? await tx.$queryRawUnsafe(
      'SELECT stock_quantity FROM product_variants WHERE id=$1::uuid AND product_id=$2::uuid', variant_id, productId,
    ) : [];
    if (variant_id && !variant) throw new HttpError(404, 'Product option not found.');
    const record = variant ?? product;
    if ((record.stock_quantity ?? 0) !== current_stock) throw new HttpError(409, 'Stock changed. Reload before submitting a count.');
    if (current_stock === counted_stock) return;
    await setStockAuditContext(tx, reason, actorId);
    if (variant) {
      await tx.$executeRawUnsafe(
        `UPDATE product_variants SET stock_quantity=$1,revision=revision+1,updated_at=NOW()
         WHERE id=$2::uuid AND product_id=$3::uuid`, counted_stock, variant_id, productId,
      );
    } else {
      await tx.$executeRawUnsafe(
        'UPDATE products SET stock_quantity=$1,in_stock=$1>0,updated_at=NOW() WHERE id=$2::uuid',
        counted_stock, productId,
      );
    }
  });
}
