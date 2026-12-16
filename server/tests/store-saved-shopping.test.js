import { beforeEach, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import { errorHandler } from '../src/middleware/errors.js';

process.env.SECRET_KEY = 'synthetic-saved-shopping-test-only-secret';
process.env.DATABASE_URL = 'postgresql://test:test@localhost:5432/test';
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
const app = express().use(express.json(), ecommerceRouter, errorHandler);
const userId = '11111111-1111-4111-8111-111111111111';
const productId = '22222222-2222-4222-8222-222222222222';
const variantId = '33333333-3333-4333-8333-333333333333';
const savedId = '44444444-4444-4444-8444-444444444444';
const auth = (call) => call.set('authorization', 'Bearer ' + userId);

beforeEach(() => {
  vi.resetAllMocks();
  db.$transaction.mockImplementation((work) => work(db));
});

it('validates wishlist IDs and saves a product only to the authenticated account', async () => {
  await request(app).get('/wishlist').expect(401);
  await auth(request(app).put('/wishlist/invalid')).expect(422);
  db.$queryRawUnsafe.mockResolvedValueOnce([]);
  db.$executeRawUnsafe.mockResolvedValueOnce(1);
  await auth(request(app).put('/wishlist/' + productId)).expect(204);
  expect(db.$executeRawUnsafe).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('ON CONFLICT DO NOTHING'), userId, productId);
  db.$queryRawUnsafe.mockResolvedValueOnce([{ id: productId, name: 'Shirt', available: true }]);
  const result = await auth(request(app).get('/wishlist')).expect(200);
  expect(result.headers['cache-control']).toBe('private, no-store');
  expect(db.$queryRawUnsafe).toHaveBeenLastCalledWith(expect.stringContaining('w.user_id=$1'), userId);
});

it('scopes saved cart restores to their owner before touching the active cart', async () => {
  const path = '/saved-carts/' + savedId + '/restore';
  await request(app).post(path).expect(401);
  await auth(request(app).post('/saved-carts')).send({ id: savedId, name: ' ' }).expect(422);
  db.$queryRawUnsafe.mockResolvedValueOnce([]).mockResolvedValueOnce([]);
  await auth(request(app).post(path)).expect(404);
  expect(db.$queryRawUnsafe).toHaveBeenLastCalledWith(expect.stringContaining('user_id=$2::uuid'), savedId, userId);
  expect(db.$executeRawUnsafe).not.toHaveBeenCalled();
});

it('reports unavailable selections without replacing an existing cart', async () => {
  const item = { product_id: productId, variant_id: variantId, product_name: 'Shirt', quantity: 2 };
  const live = { ...item, id: productId, name: 'Shirt', cart_id: savedId, quantity: 1, is_active: true,
    variant_active: true, variant_stock: 1, variant_price: '15.00' };
  db.$queryRawUnsafe.mockResolvedValueOnce([]).mockResolvedValueOnce([{ items: [item] }])
    .mockResolvedValueOnce([]).mockResolvedValueOnce([live]).mockResolvedValueOnce([live]).mockResolvedValueOnce([live]);
  const result = await auth(request(app).post('/saved-carts/' + savedId + '/restore')).expect(200);
  expect(result.body).toMatchObject({
    restored: 0, skipped: [item], cart: { items: [{ quantity: 1, unit_price: '15.00' }] },
  });
  expect(db.$executeRawUnsafe).not.toHaveBeenCalled();
});
