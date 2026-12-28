import { config } from '../config.js';
import { enqueueDurable } from '../jobs/durable.js';
import { prisma } from '../lib/prisma.js';
import { escapeHtml, sendEmail } from './email.js';

export async function reminderPreference(userId) {
  const [value] = await prisma.$queryRawUnsafe('SELECT enabled FROM store_cart_reminders WHERE user_id=$1::uuid', userId);
  return value ?? { enabled: false };
}

export async function saveReminderPreference(userId, enabled) {
  await prisma.$executeRawUnsafe(
    `INSERT INTO store_cart_reminders(user_id,enabled) VALUES($1::uuid,$2)
     ON CONFLICT(user_id) DO UPDATE SET enabled=EXCLUDED.enabled,updated_at=NOW()`, userId, enabled,
  );
  return { enabled };
}

export function queueCartReminders() {
  return prisma.$transaction(async (tx) => {
    const rows = await tx.$queryRawUnsafe(
      `SELECT p.user_id,a.activity FROM store_cart_reminders p JOIN users u ON u.id=p.user_id
       CROSS JOIN LATERAL(SELECT date_trunc('milliseconds',MAX(c.updated_at)) activity FROM cart_items c WHERE c.user_id=p.user_id) a
       WHERE p.enabled AND u.is_verified AND u.is_active AND a.activity BETWEEN NOW()-INTERVAL '14 days' AND NOW()-INTERVAL '24 hours'
       AND (p.queued_for IS NULL OR p.queued_for<a.activity)
       AND (p.sent_for IS NULL OR p.sent_for<NOW()-INTERVAL '48 hours')
       ORDER BY a.activity,p.user_id LIMIT 100 FOR UPDATE OF p SKIP LOCKED`,
    );
    for (const row of rows) {
      await enqueueDurable('send_store_cart_reminder', { userId: row.user_id, activity: row.activity }, { db: tx });
      await tx.$executeRawUnsafe('UPDATE store_cart_reminders SET queued_for=$2::timestamptz WHERE user_id=$1::uuid', row.user_id, row.activity);
    }
    return rows.length;
  });
}

export async function sendCartReminder({ userId, activity }) {
  const [buyer] = await prisma.$queryRawUnsafe(
    `SELECT u.email FROM store_cart_reminders p JOIN users u ON u.id=p.user_id
     WHERE p.user_id=$1::uuid AND p.enabled AND u.is_verified AND u.is_active
     AND (p.sent_for IS NULL OR p.sent_for<$2::timestamptz)
     AND (SELECT date_trunc('milliseconds',MAX(c.updated_at)) FROM cart_items c WHERE c.user_id=p.user_id)=$2::timestamptz`,
    userId, activity,
  );
  if (!buyer) return;
  const url = new URL('/store/cart', config.FRONTEND_URL).toString();
  const sent = await sendEmail(buyer.email, 'Your NeuroGibs Lab cart is saved',
    `<p>You still have items in your NeuroGibs Lab cart.</p><p><a href="${escapeHtml(url)}">View cart or change reminders</a></p>`,
    `You still have items in your NeuroGibs Lab cart. View cart or change reminders: ${url}`);
  if (!sent) throw new Error('Cart reminder email is unavailable.');
  await prisma.$executeRawUnsafe('UPDATE store_cart_reminders SET sent_for=$2::timestamptz WHERE user_id=$1::uuid', userId, activity);
}
