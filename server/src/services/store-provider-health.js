import { performance } from 'node:perf_hooks';
import { prisma } from '../lib/prisma.js';
import { paymentProbes } from './payments.js';

export async function probeProvider(provider, probe) {
  if (!probe.configured()) return { provider, status: 'unconfigured', latency_ms: 0 };
  const start = performance.now();
  let status;
  try { await probe.check(); status = 'reachable'; }
  catch { status = 'unavailable'; }
  return { provider, status, latency_ms: Math.round(performance.now() - start) };
}

export async function refreshProviderHealth() {
  const snapshots = await Promise.all(Object.entries(paymentProbes).map(([provider, probe]) => probeProvider(provider, probe)));
  await prisma.$executeRawUnsafe(
    `INSERT INTO store_provider_health(provider,status,latency_ms,checked_at)
     SELECT provider,status,latency_ms,NOW() FROM jsonb_to_recordset($1::jsonb) AS r(provider text,status text,latency_ms int)
     ON CONFLICT(provider) DO UPDATE SET status=EXCLUDED.status,latency_ms=EXCLUDED.latency_ms,checked_at=EXCLUDED.checked_at`,
    JSON.stringify(snapshots),
  );
  return snapshots;
}

export function providerHealth() {
  return prisma.$queryRawUnsafe('SELECT provider,status,latency_ms,checked_at FROM store_provider_health ORDER BY provider');
}
