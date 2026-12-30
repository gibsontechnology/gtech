import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({
  $executeRawUnsafe: vi.fn(),
  $queryRawUnsafe: vi.fn(),
  $transaction: vi.fn(),
}));
vi.mock('../src/lib/prisma.js', () => ({ prisma: db }));

const { runSqlMigrations, MIGRATION_TRANSACTION_OPTIONS } = await import('../src/lib/migrations.js');

describe('runSqlMigrations', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, 'log').mockImplementation(() => {});
    db.$executeRawUnsafe.mockResolvedValue(0);
  });

  it('gives each migration far more than Prisma\'s 5 s default', async () => {
    // Everything except the newest file is already applied.
    db.$queryRawUnsafe.mockImplementation(async () => {
      const { readdir } = await import('node:fs/promises');
      const files = (await readdir(new URL('../migrations', import.meta.url))).filter((n) => /^\d+.*\.sql$/.test(n)).sort();
      return files.slice(0, -1).map((name) => ({ name }));
    });
    const tx = { $queryRawUnsafe: vi.fn().mockResolvedValue([]), $executeRawUnsafe: vi.fn().mockResolvedValue(0) };
    db.$transaction.mockImplementation(async (fn) => fn(tx));

    await runSqlMigrations();

    expect(db.$transaction).toHaveBeenCalledTimes(1);
    expect(db.$transaction.mock.calls[0][1]).toBe(MIGRATION_TRANSACTION_OPTIONS);
    expect(MIGRATION_TRANSACTION_OPTIONS.timeout).toBeGreaterThanOrEqual(60_000);
  });

  it('names the failing migration file in the error', async () => {
    db.$queryRawUnsafe.mockResolvedValue([]);
    db.$transaction.mockRejectedValue(new Error('Transaction already closed'));

    await expect(runSqlMigrations()).rejects.toThrow(/^\d+_[\w-]+\.sql: Transaction already closed$/);
  });
});
