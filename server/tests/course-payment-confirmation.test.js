import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({ query: vi.fn(), execute: vi.fn() }));
vi.mock('../src/lib/prisma.js', () => ({ prisma: {} }));
const { confirmCoursePayment } = await import('../src/services/course-coupons.js');

const userId = '11111111-1111-4111-8111-111111111111';
const courseId = '33333333-3333-4333-8333-333333333333';
const payment = { id: '44444444-4444-4444-8444-444444444444', user_id: userId, course_id: courseId, amount: '25.00', status: 'pending' };
const intent = (overrides = {}) => ({
  id: 'pi_test', status: 'succeeded', amount_received: 2500, currency: 'usd',
  metadata: { type: 'course_purchase', course_id: courseId, user_id: userId }, ...overrides,
});
let committed;
const tx = { $queryRawUnsafe: db.query, $executeRawUnsafe: db.execute };
const fakeDb = { $transaction: async (fn) => { const out = await fn(tx); committed = true; return out; } };

function rows({ paymentRow = payment, claims = [], enrollment } = {}) {
  db.query.mockImplementation(async (sql) => {
    if (sql.includes('FROM course_payments')) return paymentRow ? [paymentRow] : [];
    if (sql.includes('UPDATE coupon_claims')) return claims;
    if (sql.includes('SELECT * FROM enrollments')) return enrollment ? [enrollment] : [];
    if (sql.includes('UPDATE enrollments')) return [{ ...enrollment, subscription_only: false }];
    if (sql.includes('INSERT INTO enrollments')) return [{ id: 'new-enrollment', user_id: userId, course_id: courseId }];
    return [];
  });
}
const sqlRan = (text) => [...db.query.mock.calls, ...db.execute.mock.calls].some(([sql]) => sql.includes(text));

beforeEach(() => { vi.clearAllMocks(); committed = false; vi.spyOn(console, 'error').mockImplementation(() => {}); });

describe('confirmCoursePayment', () => {
  it('marks the payment paid, redeems the coupon and enrolls inside one transaction', async () => {
    rows({ claims: [{ coupon_id: 'c1', user_id: userId, course_id: courseId, discount_applied: 5 }] });
    const result = await confirmCoursePayment(intent(), { currency: 'USD', db: fakeDb });
    expect(result.status).toBe('paid');
    expect(result.enrollment.id).toBe('new-enrollment');
    expect(committed).toBe(true);
    expect(sqlRan("SET status='paid'")).toBe(true);
    expect(sqlRan('INSERT INTO coupon_redemptions')).toBe(true);
  });

  it.each([
    ['a different amount', { amount_received: 100 }],
    ['a different currency', { currency: 'eur' }],
    ['another course in the metadata', { metadata: { type: 'course_purchase', course_id: 'other', user_id: userId } }],
    ['another user in the metadata', { metadata: { type: 'course_purchase', course_id: courseId, user_id: 'other' } }],
  ])('grants no access when Stripe reports %s', async (_, overrides) => {
    rows();
    expect((await confirmCoursePayment(intent(overrides), { currency: 'USD', db: fakeDb })).status).toBe('mismatch');
    expect(sqlRan("SET status='paid'")).toBe(false);
    expect(sqlRan('INSERT INTO enrollments')).toBe(false);
  });

  it('refuses to confirm another learner’s payment and ignores unfinished intents', async () => {
    rows();
    expect((await confirmCoursePayment(intent(), { userId: 'someone-else', db: fakeDb })).status).toBe('not_found');
    expect((await confirmCoursePayment(intent({ status: 'processing' }), { db: fakeDb })).status).toBe('unpaid');
    expect(sqlRan('INSERT INTO enrollments')).toBe(false);
  });

  it('is idempotent when the webhook and the learner both confirm', async () => {
    rows({ paymentRow: { ...payment, status: 'paid' }, enrollment: { id: 'e1', subscription_only: false, status: 'active' } });
    const result = await confirmCoursePayment(intent(), { currency: 'USD', db: fakeDb });
    expect(result).toEqual({ status: 'already_paid', enrollment: expect.objectContaining({ id: 'e1' }) });
    expect(sqlRan('coupon_redemptions')).toBe(false);
    expect(sqlRan('INSERT INTO enrollments')).toBe(false);
  });

  it('upgrades a subscription-only enrollment to a purchased one', async () => {
    rows({ enrollment: { id: 'e2', subscription_only: true, status: 'active' } });
    const result = await confirmCoursePayment(intent(), { currency: 'USD', db: fakeDb });
    expect(result.enrollment).toMatchObject({ id: 'e2', subscription_only: false });
  });
});
