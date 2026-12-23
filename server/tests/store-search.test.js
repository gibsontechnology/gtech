import { beforeEach, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import { errorHandler } from '../src/middleware/errors.js';

process.env.SECRET_KEY = 'synthetic-store-search-test-only-secret';
process.env.DATABASE_URL = 'postgresql://test:test@localhost:5432/test';
process.env.PAYMENT_CURRENCY = 'LRD';

const db = vi.hoisted(() => ({ $queryRawUnsafe: vi.fn() }));
vi.mock('../src/lib/prisma.js', () => ({ prisma: db }));
const { ecommerceRouter } = await import('../src/routes/ecommerce.js');
const app = express().use(ecommerceRouter, errorHandler);
const category = '11111111-1111-4111-8111-111111111111';

beforeEach(() => db.$queryRawUnsafe.mockReset());

it('returns public category counts and a page of results with bound filters', async () => {
  const result = { total: 23, items: [{ id: 'product' }], categories: [{ id: category, name: 'Books', count: 23 }] };
  db.$queryRawUnsafe.mockResolvedValueOnce([result]);
  await request(app).get('/products/search').query({
    q: '  field   guide  ', category, availability: 'in_stock', min_price: '1.25', max_price: '50',
    sort: 'price_asc', page: 2, page_size: 10,
  }).expect(200, { ...result, page: 2, page_size: 10, currency: 'LRD' });
  expect(db.$queryRawUnsafe).toHaveBeenCalledWith(expect.stringContaining('ORDER BY catalog_price ASC'),
    'field guide', 'field guide%', 'in_stock', '1.25', '50', category, 10, 10);
});

it.each([
  { sort: 'name' }, { page: 0 }, { page_size: 51 }, { min_price: '-1' },
  { min_price: '12.01', max_price: '12' }, { category: 'wrong' }, { availability: 'yes' },
])('rejects invalid search inputs before querying the catalog (%j)', async (query) => {
  await request(app).get('/products/search').query(query).expect(422);
  expect(db.$queryRawUnsafe).not.toHaveBeenCalled();
});

it('returns limited suggestions and treats SQL wildcard characters literally', async () => {
  const results = [{ id: 'product', name: 'Cable' }];
  db.$queryRawUnsafe.mockResolvedValueOnce(results);
  await request(app).get('/products/suggestions').query({ q: 'ab_!%' }).expect(200, results);
  await request(app).get('/products/suggestions').query({ q: 'x' }).expect(422);
  expect(db.$queryRawUnsafe).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('LIMIT 6'), 'ab_!%', 'ab!_!!!%%');
});
