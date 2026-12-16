import { beforeEach, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import { errorHandler } from '../src/middleware/errors.js';

process.env.SECRET_KEY = 'synthetic-store-configuration-test-secret';
process.env.DATABASE_URL = 'postgresql://test:test@localhost:5432/test';
process.env.ENVIRONMENT = 'test';

const db = vi.hoisted(() => ({ $queryRawUnsafe: vi.fn(), $executeRawUnsafe: vi.fn(), $transaction: vi.fn() }));
const createIntent = vi.hoisted(() => vi.fn());
const createRefund = vi.hoisted(() => vi.fn());
const retrieveIntent = vi.hoisted(() => vi.fn());
vi.mock('../src/lib/prisma.js', () => ({ prisma: db }));
vi.mock('stripe', () => ({ default: class {
  paymentIntents = { create: createIntent, retrieve: retrieveIntent };
  refunds = { create: createRefund };
} }));
vi.mock('../src/auth/middleware.js', () => {
  const requireUser = (q, s, next) => {
    const authorization = q.get('Authorization');
    if (!authorization) return s.sendStatus(401);
    q.user = { id: '11111111-1111-4111-8111-111111111111', authorized: authorization === 'Bearer staff' };
    next();
  };
  return { requireUser, requirePermissions: () => [requireUser, (q, s, next) => q.user.authorized ? next() : s.sendStatus(403)] };
});

const { ecommerceRouter } = await import('../src/routes/ecommerce.js');
const { resolveShipping } = await import('../src/services/store-shipping.js');
const { createStripeIntent, refundProviders } = await import('../src/services/payments.js');
const app = express().use(express.json(), ecommerceRouter, errorHandler);
const productId = '22222222-2222-4222-8222-222222222222';
const id = '33333333-3333-4333-8333-333333333333';
const staff = (call) => call.set('Authorization', 'Bearer staff');
const customer = (call) => call.set('Authorization', 'Bearer customer');
const rate = { id, country: 'Liberia', city: 'Monrovia', service: 'Same day', amount: 4.5 };
const nationalRate = { ...rate, id: productId, city: '', service: 'Standard', amount: 5 };

beforeEach(() => {
  vi.resetAllMocks();
  db.$transaction.mockImplementation((work) => work(db));
});

it('restricts variant saves to ecommerce staff and rejects invalid prices', async () => {
  const path = '/admin/products/' + productId + '/variants';
  const variant = { sku: 'BLUE-L', title: 'Blue, Large', stock_quantity: 3, price: '15.50', is_active: true };
  await request(app).post(path).send(variant).expect(401);
  await customer(request(app).post(path)).send(variant).expect(403);
  await staff(request(app).post(path)).send({ ...variant, price: '1.999' }).expect(422);
  expect(db.$transaction).not.toHaveBeenCalled();
  db.$queryRawUnsafe.mockResolvedValueOnce([{ id: productId }]).mockResolvedValueOnce([{ id, revision: 0, ...variant }]);
  await staff(request(app).post(path)).send(variant).expect(201, { id, revision: 0, ...variant });
  db.$queryRawUnsafe.mockResolvedValueOnce([{ id: productId }]).mockResolvedValueOnce([]);
  await staff(request(app).put(path + '/' + id)).send({ ...variant, revision: 0 }).expect(409);
});

it('validates and restricts shipping rate configuration', async () => {
  const path = '/admin/shipping/rates';
  const body = { country: ' LR ', city: '', service: 'Standard', amount: '5.00', is_active: true };
  await request(app).post(path).send(body).expect(401);
  await customer(request(app).post(path)).send(body).expect(403);
  await staff(request(app).post(path)).send({ ...body, amount: '-1' }).expect(422);
  db.$queryRawUnsafe.mockResolvedValueOnce([{ ...nationalRate, is_active: true }]);
  await staff(request(app).post(path)).send(body).expect(201, { ...nationalRate, amount: '5.00', is_active: true });
  expect(db.$queryRawUnsafe).toHaveBeenLastCalledWith(expect.stringContaining('INSERT INTO shipping_rates'),
    'Liberia', '', 'Standard', '5.00', true, expect.any(String));
});

it('returns exact-city rates ahead of country rates and rejects stale or unselected quotes', async () => {
  const path = '/shipping/options?country=lr&city=monrovia';
  await request(app).get(path).expect(401);
  await customer(request(app).get('/shipping/options?country=X')).expect(422);
  db.$queryRawUnsafe.mockResolvedValue([{ configured: true, rates: [rate, nationalRate] }]);
  await customer(request(app).get(path)).expect(200, { configured: true, rates: [{ ...rate, amount: '4.50' }] });
  const address = { country: 'Liberia', city: 'Monrovia' };
  await expect(resolveShipping(db, address, { rate_id: id, amount: 0 })).rejects.toMatchObject({ status: 409 });
  await expect(resolveShipping(db, address, { rate_id: productId, amount: '5.00' })).rejects.toMatchObject({ status: 409 });
  await expect(resolveShipping(db, address)).rejects.toMatchObject({ status: 409 });
  await expect(resolveShipping(db, address, { rate_id: id, amount: '4.50' })).resolves.toMatchObject({ shippingAmount: 450 });
});

it('sends Stripe the full number of cents for a decimal order total', async () => {
  createIntent.mockResolvedValueOnce({ client_secret: 'mock_secret', id: 'mock_intent' });
  await createStripeIntent('4.14', { order_id: id }, 'USD', 'store-test-purchase');
  expect(createIntent).toHaveBeenCalledWith(
    expect.objectContaining({ amount: 414, metadata: { order_id: id } }),
    expect.objectContaining({ idempotencyKey: 'store-test-purchase' }),
  );
});

it('matches the Stripe payment to the order and uses the refund ID as its idempotency key', async () => {
  retrieveIntent.mockResolvedValueOnce({
    id: 'payment', status: 'succeeded', metadata: { order_id: id }, amount_received: 414, currency: 'usd',
  });
  await expect(refundProviders.stripe.payment({ order_id: id, payment_intent_id: 'payment' })).resolves
    .toEqual({ id: 'payment', amount: 414, currency: 'USD' });
  createRefund.mockResolvedValueOnce({ id: 'refund', status: 'pending', amount: 414, currency: 'usd',
    metadata: { gtech_refund_id: id } });
  await expect(refundProviders.stripe.create({ id, amount: '4.14', provider_payment_id: 'payment' })).resolves
    .toMatchObject({ id: 'refund', requestId: id, status: 'pending' });
  expect(createRefund).toHaveBeenCalledWith({
    payment_intent: 'payment', amount: 414, metadata: { gtech_refund_id: id },
  }, expect.objectContaining({ idempotencyKey: id }));
});

it('refunds the matching PayPal capture with a request ID and partial amount', async () => {
  const fetchMock = vi.fn()
    .mockResolvedValueOnce(Response.json({ access_token: 'synthetic' }))
    .mockResolvedValueOnce(Response.json({ purchase_units: [{
      reference_id: id, payments: { captures: [{ id: 'capture', status: 'COMPLETED', amount: { value: '8.00', currency_code: 'USD' } }] },
    }] }))
    .mockResolvedValueOnce(Response.json({ access_token: 'synthetic' }))
    .mockResolvedValueOnce(Response.json({ id: 'provider-refund', status: 'COMPLETED', custom_id: id,
      amount: { value: '4.00', currency_code: 'USD' } }));
  vi.stubGlobal('fetch', fetchMock);
  try {
    const payment = await refundProviders.paypal.payment({ order_id: id, payment_reference: 'provider-order' });
    expect(payment).toEqual({ id: 'capture', amount: 800, currency: 'USD' });
    await expect(refundProviders.paypal.create({ id, provider_payment_id: payment.id, amount: '4', currency: 'USD' })).resolves
      .toEqual({ id: 'provider-refund', requestId: id, amount: 400, currency: 'USD', status: 'succeeded' });
    expect(fetchMock).toHaveBeenLastCalledWith(expect.stringContaining('/v2/payments/captures/capture/refund'), expect.objectContaining({
      method: 'POST', headers: expect.objectContaining({ 'PayPal-Request-Id': id }),
      body: JSON.stringify({ amount: { value: '4.00', currency_code: 'USD' }, custom_id: id }),
    }));
  } finally {
    vi.unstubAllGlobals();
  }
});
