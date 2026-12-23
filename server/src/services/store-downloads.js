import { randomUUID } from 'node:crypto';
import { HttpError } from '../lib/http-error.js';
import { prisma } from '../lib/prisma.js';

export const maxDownloadBytes = 10 * 1024 * 1024;

export async function addStoreDownload(productId, actorId, file) {
  if (!file?.buffer.length || file.buffer.length > maxDownloadBytes) throw new HttpError(422, 'Choose a file up to 10 MB.');
  const filename = file.originalname.replace(/[\x00-\x1f\x7f/\\]/g, '_').trim().slice(-160) || 'download';
  return prisma.$transaction(async (tx) => {
    const [product] = await tx.$queryRawUnsafe('SELECT id FROM products WHERE id=$1::uuid FOR UPDATE', productId);
    if (!product) throw new HttpError(404, 'Product not found');
    const [row] = await tx.$queryRawUnsafe(
      `INSERT INTO store_download_files(id,product_id,filename,size_bytes,content,created_by)
       SELECT $1::uuid,$2::uuid,$3,$4,$5,$6::uuid WHERE (
         SELECT COUNT(*) FROM store_download_files WHERE product_id=$2::uuid AND available_to_new_orders
       ) < 10 RETURNING id,filename,size_bytes,created_at,available_to_new_orders`,
      randomUUID(), productId, filename, file.buffer.length, file.buffer, actorId,
    );
    if (!row) throw new HttpError(409, 'This product already has ten active download files.');
    return row;
  });
}

export function listStoreDownloads(productId) {
  return prisma.$queryRawUnsafe(
    `SELECT id,filename,size_bytes,created_at FROM store_download_files
     WHERE product_id=$1::uuid AND available_to_new_orders ORDER BY created_at,id`, productId,
  );
}

export function retireStoreDownload(productId, fileId) {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRawUnsafe('SELECT id FROM products WHERE id=$1::uuid FOR UPDATE', productId);
    const updated = await tx.$executeRawUnsafe(
      'UPDATE store_download_files SET available_to_new_orders=false WHERE id=$1::uuid AND product_id=$2::uuid',
      fileId, productId,
    );
    if (!updated) throw new HttpError(404, 'File not found');
  });
}

export function snapshotOrderDownloads(tx, orderId) {
  return tx.$executeRawUnsafe(
    `INSERT INTO order_download_files(order_item_id,file_id)
     SELECT oi.id,f.id FROM order_items oi JOIN store_download_files f ON f.product_id=oi.product_id
     WHERE oi.order_id=$1::uuid AND f.available_to_new_orders ON CONFLICT DO NOTHING`, orderId,
  );
}

const entitled = `FROM order_download_files grants JOIN order_items i ON i.id=grants.order_item_id
  JOIN store_download_files f ON f.id=grants.file_id JOIN orders o ON o.id=i.order_id
  WHERE o.id=$1::uuid AND o.user_id=$2::uuid AND o.payment_status='completed'
  AND o.status NOT IN ('refunded','cancelled')
  AND (NOT o.payment_review_required OR o.payment_reviewed_at IS NOT NULL)
  AND i.quantity > COALESCE((
    SELECT SUM(r.quantity) FROM order_returns r WHERE r.order_item_id=i.id AND r.status='received'
    AND EXISTS(SELECT 1 FROM order_refunds refund WHERE refund.return_id=r.id AND refund.status='succeeded')
  ),0)`;

export async function listOrderDownloads(userId, orderId) {
  const [owned] = await prisma.$queryRawUnsafe('SELECT id FROM orders WHERE id=$1::uuid AND user_id=$2::uuid', orderId, userId);
  if (!owned) throw new HttpError(404, 'Order not found');
  return prisma.$queryRawUnsafe(
    `SELECT DISTINCT f.id,f.filename,f.size_bytes ${entitled} ORDER BY f.filename,f.id`, orderId, userId,
  );
}

export async function getOrderDownload(userId, orderId, fileId) {
  const [file] = await prisma.$queryRawUnsafe(
    `SELECT f.filename,f.content ${entitled} AND f.id=$3::uuid LIMIT 1`, orderId, userId, fileId,
  );
  if (!file) throw new HttpError(404, 'Download unavailable');
  return file;
}
