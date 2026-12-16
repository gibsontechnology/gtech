import { beforeEach, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';

const mocks = vi.hoisted(() => ({
  query: vi.fn(), execute: vi.fn(), transaction: vi.fn(), retrieve: vi.fn(), capture: vi.fn(), stripeRetrieve: vi.fn(),
}));
vi.mock('../src/lib/prisma.js', () => ({
  prisma: { $queryRawUnsafe: mocks.query, $executeRawUnsafe: mocks.execute, $transaction: mocks.transaction },
}));
vi.mock('../src/auth/middleware.js', () => ({
  requireUser(q,s,next) {
    if (!q.get('authorization')) return s.sendStatus(401);
    q.user = { id: '11111111-1111-4111-8111-111111111111' };
    next();
  },
}));
vi.mock('../src/services/payments.js', () => ({
  capturePayPalOrder: mocks.capture,
  retrievePayPalOrder: mocks.retrieve,
  retrieveStripeIntent: mocks.stripeRetrieve,
  paypalApproval: () => null,
}));
const { paymentsRouter } = await import('../src/routes/payments.js');
const { errorHandler } = await import('../src/middleware/errors.js');
const app = express().use(express.json(), paymentsRouter, errorHandler);
const orderId = '22222222-2222-4222-8222-222222222222';
const userId = '11111111-1111-4111-8111-111111111111';
const reference = 'TESTORDER456';
const order = { id: orderId, user_id: userId, total: '13.00', payment_currency: 'USD',
  payment_status: 'pending', status: 'payment_pending', payment_provider: 'paypal', payment_reference: reference };
const approve = { status: 'APPROVED', purchase_units: [{ reference_id: orderId, amount: { value: '13.00', currency_code: 'USD' } }] };
const post = path => request(app).post(path).set('authorization', 'Bearer test').send({});

beforeEach(() => {
  vi.resetAllMocks();
  mocks.transaction.mockImplementation(fn => fn({ $queryRawUnsafe: mocks.query, $executeRawUnsafe: mocks.execute }));
});

it('requires ownership before accessing a PayPal order or requesting capture', async () => {
  await request(app).post('/paypal/capture/' + reference).expect(401);
  await post('/paypal/capture/bad-reference').expect(422);
  mocks.query.mockResolvedValueOnce([]);
  await post('/paypal/capture/' + reference).expect(404);
  expect(mocks.query).toHaveBeenCalledWith(expect.stringContaining('user_id=$2::uuid'), reference, userId);
  expect(mocks.retrieve).not.toHaveBeenCalled();
  expect(mocks.capture).not.toHaveBeenCalled();
});

it('does not record a completed PayPal order with the wrong captured currency', async () => {
  mocks.query.mockResolvedValueOnce([order]);
  mocks.retrieve.mockResolvedValueOnce(approve);
  mocks.capture.mockResolvedValueOnce({ status: 'COMPLETED', purchase_units: [{ ...approve.purchase_units[0],
    payments: { captures: [{ status: 'COMPLETED', amount: { value: '13.00', currency_code: 'EUR' } }] } }] });
  await post('/paypal/capture/' + reference).expect(409);
  expect(mocks.transaction).not.toHaveBeenCalled();
});

it('resumes a saved Stripe intent without creating a second payment', async () => {
  const existing = { ...order, payment_provider: 'stripe', payment_intent_id: 'pi_existing', payment_reference: null };
  mocks.query.mockResolvedValueOnce([existing]).mockResolvedValueOnce([existing]);
  mocks.stripeRetrieve.mockResolvedValueOnce({ status: 'requires_payment_method', metadata: { order_id: orderId },
    amount: 1300, currency: 'usd', client_secret: 'synthetic_secret' });
  const { body } = await post('/stripe/intent/' + orderId).expect(200);
  expect(body).toMatchObject({ order_id: orderId, client_secret: 'synthetic_secret', payment_complete: false });
  expect(mocks.stripeRetrieve).toHaveBeenCalledExactlyOnceWith('pi_existing');
  expect(mocks.execute).toHaveBeenCalledTimes(1);
});
