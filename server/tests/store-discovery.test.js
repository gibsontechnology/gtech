import { beforeEach, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import { errorHandler } from '../src/middleware/errors.js';

process.env.SECRET_KEY = 'synthetic-store-discovery-test-secret';
process.env.DATABASE_URL = 'postgresql://test:test@localhost:5432/test';
process.env.PAYMENT_CURRENCY = 'LRD';

const db = vi.hoisted(() => ({ $queryRawUnsafe: vi.fn(), $executeRawUnsafe: vi.fn(), $transaction: vi.fn() }));
vi.mock('../src/lib/prisma.js', () => ({ prisma: db }));
vi.mock('../src/auth/middleware.js', () => {
  const requireUser = (q, s, next) => {
    const token = q.get('authorization');
    if (!token) return s.sendStatus(401);
    q.user = { id: token.slice(7) };
    next();
  };
  return { requireUser, requirePermissions: () => [requireUser] };
});

const { ecommerceRouter } = await import('../src/routes/ecommerce.js');
const app = express().use(ecommerceRouter, errorHandler);
const userId = '11111111-1111-4111-8111-111111111111';
const productId = '22222222-2222-4222-8222-222222222222';
const item = { id: productId, name: 'Shirt', price: '12.00', in_stock: true };
const pricedItem = { ...item, currency: 'LRD' };
const auth = (call) => call.set('Authorization', 'Bearer ' + userId);

beforeEach(() => {
  vi.resetAllMocks();
  db.$transaction.mockImplementation((work) => work(db));
});

it('returns public recommendations and validates the requested product', async () => {
  await request(app).get('/products/invalid/related').expect(422);
  db.$queryRawUnsafe.mockResolvedValueOnce([]).mockResolvedValueOnce([{ items: [item] }]);
  const url = '/products/' + productId + '/related';
  await request(app).get(url).expect(404);
  await request(app).get(url).expect(200, [pricedItem]);
  expect(db.$queryRawUnsafe).toHaveBeenLastCalledWith(expect.stringContaining('source.is_active'), productId);
});

it('deduplicates bounded guest product summaries', async () => {
  await request(app).get('/product-summaries').query({ ids: 'invalid' }).expect(422);
  db.$queryRawUnsafe.mockResolvedValueOnce([item]);
  await request(app).get('/product-summaries').query({ ids: [productId, productId].join(',') }).expect(200, [pricedItem]);
  expect(db.$queryRawUnsafe).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('p.is_active'), [productId]);
});

it('requires an account and scopes reading, recording and clearing history to it', async () => {
  await request(app).get('/recently-viewed').expect(401);
  await request(app).put('/recently-viewed/' + productId).expect(401);
  await request(app).delete('/recently-viewed').expect(401);
  await auth(request(app).put('/recently-viewed/invalid')).expect(422);
  db.$queryRawUnsafe.mockResolvedValueOnce([item]);
  const result = await auth(request(app).get('/recently-viewed')).expect(200, [pricedItem]);
  expect(result.headers['cache-control']).toBe('private, no-store');
  expect(db.$queryRawUnsafe).toHaveBeenLastCalledWith(expect.stringContaining('seen.user_id=$1'), userId);
  db.$executeRawUnsafe.mockResolvedValueOnce(1);
  await auth(request(app).put('/recently-viewed/' + productId)).expect(204);
  expect(db.$executeRawUnsafe).toHaveBeenNthCalledWith(1, expect.stringContaining('ON CONFLICT'), userId, productId);
  await auth(request(app).delete('/recently-viewed')).expect(204);
  expect(db.$executeRawUnsafe).toHaveBeenLastCalledWith(expect.stringContaining('WHERE user_id=$1'), userId);
});
