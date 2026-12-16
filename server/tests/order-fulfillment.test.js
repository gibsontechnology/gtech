import { beforeEach, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import { errorHandler } from '../src/middleware/errors.js';

const db = vi.hoisted(() => ({
  $queryRawUnsafe: vi.fn(), $executeRawUnsafe: vi.fn(), $transaction: vi.fn(),
}));
vi.mock('../src/lib/prisma.js', () => ({ prisma: db }));
vi.mock('../src/auth/middleware.js', () => {
  const requireUser = (q, s, next) => {
    const token = q.get('Authorization');
    if (!token) return s.sendStatus(401);
    const username = token.slice(7);
    q.user = { id: users[username], username };
    next();
  };
  const auth = (roles) => [requireUser, (q, s, next) => roles.includes(q.user.username) ? next() : s.sendStatus(403)];
  return {
    requireUser,
    requireAdmin: auth(['admin']),
    requirePermissions: () => auth(['admin', 'merchant']),
  };
});

const users = {
  owner: '11111111-1111-4111-8111-111111111111',
  outsider: '22222222-2222-4222-8222-222222222222',
  merchant: '33333333-3333-4333-8333-333333333333',
  admin: '44444444-4444-4444-8444-444444444444',
};
process.env.SECRET_KEY = 'synthetic-test-key-for-order-fulfillment-only';
process.env.DATABASE_URL = 'postgresql://test:test@localhost:5432/test';
process.env.ENVIRONMENT = 'test';

const { ecommerceRouter } = await import('../src/routes/ecommerce.js');
const { adminRouter } = await import('../src/routes/admin.js');
const { updateFulfillment } = await import('../src/services/order-fulfillment.js');
const { processPaidOrder } = await import('../src/jobs/orders.js');
const app = express().use(express.json()).use('/store', ecommerceRouter).use('/admin', adminRouter).use(errorHandler);
const orderId = '55555555-5555-4555-8555-555555555555';
const ownerPath = '/store/orders/' + orderId + '/timeline';
const staffPath = '/admin/orders/' + orderId + '/timeline';
const auth = (call, user) => call.set('Authorization', 'Bearer ' + user);
const shipment = { status: 'shipped', tracking_number: 'PKG-12345', shipping_carrier: 'Delivery partner' };
const timeline = { ...shipment, events: [{ id: '1', kind: 'shipped', occurred_at: '2026-12-15T09:00:00Z' }] };

beforeEach(() => {
  vi.resetAllMocks();
  db.$transaction.mockImplementation((work) => work(db));
});

it('requires authentication and hides another buyer’s fulfillment and tracking information', async () => {
  await request(app).get(ownerPath).expect(401);
  await auth(request(app).get('/store/orders/invalid/timeline'), 'owner').expect(422);
  db.$queryRawUnsafe.mockResolvedValueOnce([]);
  await auth(request(app).get(ownerPath), 'outsider').expect(404);
  expect(db.$queryRawUnsafe).toHaveBeenLastCalledWith(expect.stringContaining('o.user_id=$2::uuid'), orderId, users.outsider);
  db.$queryRawUnsafe.mockResolvedValueOnce([timeline]);
  const response = await auth(request(app).get(ownerPath), 'owner').expect(200, timeline);
  expect(response.headers['cache-control']).toBe('private, no-store');
});

it('returns an escaped private receipt and refuses unauthenticated or foreign access', async () => {
  const path = `/store/orders/${orderId}/document`;
  await request(app).get(path).expect(401);
  await auth(request(app).get('/store/orders/wrong/document'), 'owner').expect(422);
  db.$queryRawUnsafe.mockResolvedValueOnce([]);
  await auth(request(app).get(path), 'outsider').expect(404);
  db.$queryRawUnsafe.mockResolvedValueOnce([{
    payment_status: 'completed', payment_currency: 'LRD', total: '100.00', billing_name: '<script>name</script>',
  }]).mockResolvedValueOnce([{ product_name: '<img onerror=evil>', quantity: 1, total_price: '100.00' }]);
  const response = await auth(request(app).get(path), 'owner').expect(200);
  expect(response.headers['cache-control']).toBe('private, no-store');
  expect(response.headers['content-disposition']).toContain('attachment');
  expect(response.text).toContain('LRD 100.00');
  expect(response.text).toContain('&lt;script&gt;');
  expect(response.text).not.toContain('<img onerror');
});

it('checks owned, paid entitlements before returning bytes', async () => {
  const fileId = '99999999-9999-4999-8999-999999999999';
  const path = `/store/orders/${orderId}/downloads/${fileId}`;
  await request(app).get(path).expect(401);
  await auth(request(app).get(path.replace(fileId, 'wrong')), 'owner').expect(422);
  db.$queryRawUnsafe.mockResolvedValueOnce([]);
  await auth(request(app).get(path), 'outsider').expect(404);
  expect(db.$queryRawUnsafe).toHaveBeenLastCalledWith(
    expect.stringContaining("o.payment_status='completed'"), orderId, users.outsider, fileId,
  );
  db.$queryRawUnsafe.mockResolvedValueOnce([{ filename: 'guide.pdf', content: new Uint8Array([65]) }]);
  const response = await auth(request(app).get(path), 'owner').expect(200);
  expect(response.body).toEqual(Buffer.from('A'));
  expect(response.headers['content-type']).toBe('application/octet-stream');
  expect(response.headers['content-disposition']).toContain('guide.pdf');
});

it('allows ecommerce staff to view a timeline and keeps unrelated admin routes restricted', async () => {
  await request(app).get(staffPath).expect(401);
  await auth(request(app).get(staffPath), 'owner').expect(403);
  await auth(request(app).get('/admin/orders/invalid/timeline'), 'merchant').expect(422);
  await auth(request(app).get('/admin/users'), 'merchant').expect(403);
  expect(db.$queryRawUnsafe).not.toHaveBeenCalled();
  db.$queryRawUnsafe.mockResolvedValueOnce([timeline]);
  await auth(request(app).get(staffPath), 'merchant').expect(200, timeline);
  expect(db.$queryRawUnsafe).toHaveBeenLastCalledWith(expect.stringContaining('order_fulfillment_events'), orderId, null);
});

it('records a staff shipment once and keeps the original tracking snapshot across retries', async () => {
  const statusPath = '/admin/orders/' + orderId + '/status';
  await auth(request(app).patch(statusPath), 'owner').send(shipment).expect(403);
  await auth(request(app).patch(statusPath), 'merchant').send({ status: 'shipped' }).expect(422);
  db.$queryRawUnsafe.mockResolvedValueOnce([{ status: 'processing' }])
    .mockResolvedValueOnce([{ id: orderId, ...shipment }]).mockResolvedValueOnce([])
    .mockResolvedValueOnce([{ id: orderId, ...shipment }]).mockResolvedValueOnce([]);
  await auth(request(app).patch(statusPath), 'merchant').send(shipment).expect(200);
  await auth(request(app).patch(statusPath), 'merchant').send(shipment).expect(200);
  expect(db.$executeRawUnsafe).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('order_fulfillment_events'),
    orderId, 'shipped', 'staff', users.merchant, shipment.tracking_number, shipment.shipping_carrier);
});

it('queues one confirmation whether staff or the payment worker starts fulfillment', async () => {
  const order = { id: orderId, billing_email: 'buyer@example.test', total: '10.00' };
  db.$queryRawUnsafe.mockResolvedValueOnce([{ ...order, status: 'paid' }])
    .mockResolvedValueOnce([{ ...order, status: 'processing' }]).mockResolvedValueOnce([])
    .mockResolvedValueOnce([]);
  await updateFulfillment(orderId, { status: 'processing' }, users.merchant);
  await expect(processPaidOrder(orderId)).resolves.toMatchObject({ status: 'already_processed' });
  expect(db.$executeRawUnsafe).toHaveBeenCalledTimes(2);
  expect(db.$executeRawUnsafe).toHaveBeenNthCalledWith(2, expect.stringContaining('background_jobs'),
    expect.any(String), 'send_order_confirmation', expect.any(String), 5, null);
});

it('scopes return requests to the buyer and validates the original item and quantity', async () => {
  const path = '/store/orders/' + orderId + '/returns';
  const returnId = '66666666-6666-4666-8666-666666666666';
  const body = { request_id: returnId, order_item_id: orderId, quantity: 1, reason: 'Wrong size' };
  await request(app).post(path).send(body).expect(401);
  await auth(request(app).post(path), 'owner').send({ ...body, quantity: 0 }).expect(422);
  db.$queryRawUnsafe.mockResolvedValueOnce([]);
  await auth(request(app).post(path), 'outsider').send(body).expect(404);
  expect(db.$queryRawUnsafe).toHaveBeenLastCalledWith(expect.stringContaining('user_id=$2'), orderId, users.outsider);
  db.$queryRawUnsafe.mockResolvedValueOnce([{ status: 'delivered', payment_status: 'completed' }])
    .mockResolvedValueOnce([]).mockResolvedValueOnce([{ remaining: 0 }]);
  await auth(request(app).post(path), 'owner').send(body).expect(409);
  db.$queryRawUnsafe.mockResolvedValueOnce([{ status: 'delivered', payment_status: 'completed' }])
    .mockResolvedValueOnce([]).mockResolvedValueOnce([{ remaining: 1 }])
    .mockResolvedValueOnce([{ returns: [{ id: returnId }], refunds: [] }]);
  db.$executeRawUnsafe.mockResolvedValueOnce(1);
  await auth(request(app).post(path), 'owner').send(body).expect(201);
  expect(db.$executeRawUnsafe).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('INSERT INTO order_returns'),
    returnId, orderId, body.order_item_id, 1, body.reason);
});

it('requires admin authorization and reserves the balance when queuing a refund', async () => {
  const path = '/admin/orders/' + orderId + '/refunds';
  const body = { request_id: '66666666-6666-4666-8666-666666666666', amount: '12.00', reason: 'Price adjustment' };
  const order = { status: 'delivered', payment_status: 'completed', payment_provider: 'stripe', payment_currency: 'USD',
    payment_intent_id: 'original-intent', total: '20.00' };
  await request(app).post(path).send(body).expect(401);
  await auth(request(app).post(path), 'merchant').send(body).expect(403);
  await auth(request(app).post(path), 'admin').send({ ...body, amount: '12.001' }).expect(422);
  db.$queryRawUnsafe.mockResolvedValueOnce([order]).mockResolvedValueOnce([]).mockResolvedValueOnce([{ reserved: '10.00' }]);
  await auth(request(app).post(path), 'admin').send(body).expect(409);
  db.$queryRawUnsafe.mockResolvedValueOnce([order]).mockResolvedValueOnce([]).mockResolvedValueOnce([{ reserved: '1.00' }])
    .mockResolvedValueOnce([{ returns: [], refunds: [{ id: body.request_id, status: 'queued' }] }]);
  db.$executeRawUnsafe.mockResolvedValueOnce(1);
  await auth(request(app).post(path), 'admin').send(body).expect(202);
  expect(db.$executeRawUnsafe).toHaveBeenCalledTimes(2);
  expect(db.$executeRawUnsafe).toHaveBeenNthCalledWith(2, expect.stringContaining('background_jobs'),
    expect.any(String), 'process_order_refund', JSON.stringify({ refund_id: body.request_id }), 5, null);
});
