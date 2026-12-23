import cron from 'node-cron';
import { cleanupOrphanedMedia } from './media.js';
import { cancelStaleOrders } from './orders.js';
import { cleanupExpired } from '../lib/kv.js';
import { captureMissingEngagementSnapshots } from '../services/course-engagement.js';
import { pruneStoreProductViews } from '../services/store-discovery.js';
import { queueCartReminders } from '../services/store-cart-reminders.js';
import { refreshProviderHealth } from '../services/store-provider-health.js';
import { pruneLtiHints } from '../services/course-lti.js';

const key=Symbol.for('gtech.scheduler');
export function startScheduler() {
  if (globalThis[key]) return globalThis[key];
  const utc = { timezone: 'UTC', noOverlap: true };
  const tasks = [
    cron.schedule('0 0 * * *', () => cleanupOrphanedMedia().catch((error) => console.error('cleanup_orphaned_media failed', error)), utc),
    cron.schedule('0 * * * *', () => Promise.all([cancelStaleOrders(), cleanupExpired(),pruneLtiHints()]).catch((error) => console.error('hourly maintenance failed', error)), utc),
    cron.schedule('15 * * * *', () => captureMissingEngagementSnapshots().catch((error) => console.error('engagement snapshots failed', error)), utc),
    cron.schedule('30 0 * * *', () => pruneStoreProductViews().catch((error) => console.error('product history cleanup failed', error)), utc),
    cron.schedule('35 * * * *', () => queueCartReminders().catch((error) => console.error('cart reminders failed', { message: error.message })), utc),
    cron.schedule('25 * * * *', () => refreshProviderHealth().catch((error) => console.error('provider check failed', { message: error.message })), utc),
  ];
  globalThis[key] = { stop() { for (const task of tasks) task.stop(); delete globalThis[key]; } };
  return globalThis[key];
}
