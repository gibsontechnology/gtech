import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { expect, it } from 'vitest';

// Prisma's $queryRaw cannot deserialize Postgres `void`, so a bare
// `SELECT pg_advisory_xact_lock(...)` throws at runtime ("Failed to
// deserialize column of type 'void'"). This silently stopped every SQL
// migration in production. Cast to ::text (or use $executeRaw) instead.
const files = (dir) => readdirSync(dir).flatMap((name) => {
  const full = path.join(dir, name);
  return statSync(full).isDirectory() ? files(full) : full.endsWith('.js') ? [full] : [];
});

it('never selects a void-returning pg function through $queryRaw without a cast', () => {
  const offenders = [];
  for (const file of files(path.resolve(import.meta.dirname, '../src'))) {
    for (const [index, line] of readFileSync(file, 'utf8').split('\n').entries()) {
      if (!/\$queryRaw/.test(line)) continue;
      for (const match of line.matchAll(/SELECT\s+pg_(?:advisory_(?:xact_)?lock|sleep|notify)\w*\((?:[^()]|\([^()]*\))*\)(::\w+)?/g)) {
        if (!match[1]) offenders.push(`${path.relative(process.cwd(), file)}:${index + 1}`);
      }
    }
  }
  expect(offenders).toEqual([]);
});
