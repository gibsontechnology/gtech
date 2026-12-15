import cron from 'node-cron';
import { cleanupOrphanedMedia } from './media.js';
import { cancelStaleOrders } from './orders.js';
import { cleanupExpired } from '../lib/kv.js';
import { captureMissingEngagementSnapshots } from '../services/course-engagement.js';

const key=Symbol.for('gtech.scheduler');
export function startScheduler() {
  if (globalThis[key]) return globalThis[key];
  const utc = { timezone: 'UTC', noOverlap: true };
  const tasks = [
    cron.schedule('0 0 * * *', () => cleanupOrphanedMedia().catch((error) => console.error('cleanup_orphaned_media failed', error)), utc),
    cron.schedule('0 * * * *', () => Promise.all([cancelStaleOrders(), cleanupExpired()]).catch((error) => console.error('hourly maintenance failed', error)), utc),
    cron.schedule('15 * * * *', () => captureMissingEngagementSnapshots().catch((error) => console.error('engagement snapshots failed', error)), utc),
  ];
  globalThis[key] = { stop() { for (const task of tasks) task.stop(); delete globalThis[key]; } };
  return globalThis[key];
}
