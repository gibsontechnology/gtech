import { beforeEach, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import { errorHandler } from '../src/middleware/errors.js';

process.env.SECRET_KEY = 'synthetic-store-promotion-test-secret';
process.env.DATABASE_URL = 'postgresql://test:test@localhost:5432/test';
process.env.TAX_RATE = '0.08';

const db = vi.hoisted(() => ({ $queryRawUnsafe: vi.fn() }));
vi.mock('../src/lib/prisma.js', () => ({ prisma: db }));
vi.mock('../src/auth/middleware.js', () => {
  const requireUser = (q, s, next) => {
    if (!q.get('authorization')) return s.sendStatus(401);
    q.user = { id: '11111111-1111-4111-8111-111111111111' };
    next();
  };
  return { requireUser, requirePermissions: () => [
    requireUser, (q, s, next) => q.get('authorization') === 'Bearer staff' ? next() : s.sendStatus(403),
  ] };
});

const { ecommerceRouter } = await import('../src/routes/ecommerce.js');
const { discountCents, promotionPricing } = await import('../src/services/store-promotions.js');
const app = express().use(express.json(), ecommerceRouter, errorHandler);
const id = '22222222-2222-4222-8222-222222222222';
const userId = '11111111-1111-4111-8111-111111111111';
const auth = (call, role = 'staff') => call.set('authorization', 'Bearer ' + role);

beforeEach(() => db.$queryRawUnsafe.mockReset());

it('admin creation is authenticated and scoped, with dates and amounts validated', async () => {
  const url = '/admin/promotions';
  const body = { name: 'Welcome', code: '  start-10 ', discount_type: 'percent', discount_value: 10 };
  await request(app).post(url).send(body).expect(401);
  await auth(request(app).post(url), 'buyer').send(body).expect(403);
  await auth(request(app).post(url)).send({ ...body, discount_value: 101 }).expect(422);
  await auth(request(app).post(url)).send({
    ...body, starts_at: '2026-12-17T00:00:00Z', ends_at: '2026-12-16T00:00:00Z',
  }).expect(422);
  expect(db.$queryRawUnsafe).not.toHaveBeenCalled();
  db.$queryRawUnsafe.mockResolvedValueOnce([{ id, name: 'Welcome', code: 'START-10' }]);
  await auth(request(app).post(url)).send(body).expect(201, { id, name: 'Welcome', code: 'START-10' });
  expect(db.$queryRawUnsafe).toHaveBeenCalledWith(expect.stringContaining('INSERT INTO store_promotions'),
    'Welcome', 'START-10', 'percent', 10, '0', null, null, null, null, true, expect.any(String), null, '[]');
});

it('quotes a case-insensitive coupon against the signed-in customer’s server-priced cart', async () => {
  const url = '/cart/promotion';
  await request(app).get(url).query({ code: 'start-10' }).expect(401);
  await auth(request(app).get(url), 'buyer').query({ code: 'bad code' }).expect(422);
  db.$queryRawUnsafe.mockResolvedValueOnce([{ price: '20.00', quantity: 2 }])
    .mockResolvedValueOnce([{ id, name: 'Welcome', code: 'START-10', discount_type: 'percent',
      discount_value: '10.00', max_uses: null, max_uses_per_customer: null }]);
  const response = await auth(request(app).get(url), 'buyer').query({ code: 'start-10' }).expect(200, {
    subtotal: '40.00', discount: '4.00', tax: '2.88', total: '38.88',
    promotion: { id, name: 'Welcome', code: 'START-10' },
  });
  expect(response.headers['cache-control']).toBe('private, no-store');
});

it('chooses the best remaining automatic discount and counts both held and spent uses', async () => {
  const larger = { id, name: 'Bigger', code: null, discount_type: 'fixed', discount_value: 10, max_uses: 2, max_uses_per_customer: 1 };
  const smaller = { ...larger, id: userId, name: 'Smaller', discount_value: 4, max_uses: null, max_uses_per_customer: null };
  db.$queryRawUnsafe.mockResolvedValueOnce([larger, smaller])
    .mockResolvedValueOnce([{ promotion_id: id, total: 1, customer: 1 }]);
  await expect(promotionPricing(db, { userId, subtotal: 3000, lock: true }))
    .resolves.toMatchObject({ discount: 400, promotion: { name: 'Smaller' } });
  expect(db.$queryRawUnsafe).toHaveBeenNthCalledWith(1, expect.stringContaining('FOR UPDATE'), null, '30.00', 0);
  expect(db.$queryRawUnsafe).toHaveBeenNthCalledWith(2, expect.stringContaining("status<>'cancelled'"), userId, [id]);
});

it('rounds percentage promotions to cents and never discounts more than merchandise', () => {
  expect(discountCents({ discount_type: 'percent', discount_value: 50 }, 1)).toBe(1);
  expect(discountCents({ discount_type: 'fixed', discount_value: 100 }, 49)).toBe(49);
});

it('requires all products in their specified quantities before applying a bundle promotion', async () => {
  const promotion = { id, name: 'Bundle', code: null, discount_type: 'fixed', discount_value: 10,
    max_uses: null, max_uses_per_customer: null, required_products: [
      { product_id: id, quantity: 2 }, { product_id: userId, quantity: 1 },
    ] };
  db.$queryRawUnsafe.mockResolvedValue([promotion]);
  const items = [{ product_id: id, quantity: 1 }, { product_id: id, quantity: 1 }];
  await expect(promotionPricing(db, { userId, subtotal: 3000, items })).resolves.toMatchObject({ discount: 0 });
  await expect(promotionPricing(db, { userId, subtotal: 3000, items: [...items, { product_id: userId, quantity: 1 }] }))
    .resolves.toMatchObject({ discount: 1000 });
});
