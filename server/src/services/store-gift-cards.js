import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { config } from '../config.js';
import { HttpError } from '../lib/http-error.js';
import { prisma } from '../lib/prisma.js';
import { money } from './store-shipping.js';

const hashCode = code => createHash('sha256').update(code).digest('hex');
export const giftCardRemaining = `g.amount_cents-COALESCE((
  SELECT SUM(u.amount_cents) FROM order_gift_card_uses u JOIN orders o ON o.id=u.order_id
  WHERE u.gift_card_id=g.id AND o.status<>'cancelled'
),0)+COALESCE((
  SELECT SUM(f.amount*100)::int FROM order_refunds f JOIN order_gift_card_uses u ON u.order_id=f.order_id
  WHERE u.gift_card_id=g.id AND f.status='succeeded' AND f.provider='gift_card'
),0)`;

export async function giftCardCredit(db, code, due, lock=false, userId=null) {
  if (!code) return null;
  const [card] = await db.$queryRawUnsafe(
    `SELECT id FROM store_gift_cards WHERE token_hash=$1 AND currency=$2
      AND (owner_id IS NULL OR owner_id=$3::uuid)
      AND disabled_at IS NULL AND (expires_at IS NULL OR expires_at>NOW()) ${lock ? 'FOR UPDATE' : ''}`,
    hashCode(code),config.PAYMENT_CURRENCY,userId,
  );
  if (!card) throw new HttpError(409,'This gift card is unavailable.');
  const [balance] = await db.$queryRawUnsafe(
    `SELECT (${giftCardRemaining})::int balance FROM store_gift_cards g WHERE g.id=$1::uuid`,card.id,
  );
  if (!balance.balance) throw new HttpError(409,'This gift card has no available balance.');
  return { id:card.id, available:balance.balance, applied:Math.min(balance.balance,due) };
}

export async function issueGiftCard(actorId, cents, expires, {
  db=prisma, ownerId=null, referralBuyerId=null, code=randomBytes(16).toString('hex').toUpperCase(),
}={}) {
  const [card] = await db.$queryRawUnsafe(
    `INSERT INTO store_gift_cards(id,token_hash,suffix,amount_cents,currency,issued_by,expires_at,owner_id,referral_buyer_id)
     VALUES($1::uuid,$2,$3,$4,$5,$6::uuid,$7::timestamptz,$8::uuid,$9::uuid)
     RETURNING id,suffix,amount_cents,currency,created_at,expires_at,disabled_at`,
    randomUUID(),hashCode(code),code.slice(-4),cents,config.PAYMENT_CURRENCY,actorId,expires,ownerId,referralBuyerId,
  );
  return { ...card, code };
}

export function listGiftCards() {
  return prisma.$queryRawUnsafe(
    `SELECT g.id,g.suffix,g.amount_cents,g.currency,g.created_at,g.expires_at,g.disabled_at,(${giftCardRemaining})::int balance_cents
     FROM store_gift_cards g ORDER BY g.created_at DESC,g.id LIMIT 100`,
  );
}

export async function disableGiftCard(id) {
  if (!await prisma.$executeRawUnsafe(
    'UPDATE store_gift_cards SET disabled_at=COALESCE(disabled_at,NOW()) WHERE id=$1::uuid',id,
  )) throw new HttpError(404,'Gift card not found.');
}

export async function viewGiftCardBalance(code,userId) {
  const result = await giftCardCredit(prisma,code,0,false,userId);
  return { balance:money(result.available), currency:config.PAYMENT_CURRENCY };
}

export async function reserveGiftCard(db,orderId,credit) {
  if (!credit?.applied) return;
  await db.$executeRawUnsafe(
    'INSERT INTO order_gift_card_uses(order_id,gift_card_id,amount_cents) VALUES($1::uuid,$2::uuid,$3)',
    orderId,credit.id,credit.applied,
  );
  await db.$executeRawUnsafe('UPDATE orders SET gift_card_amount=$2::numeric WHERE id=$1::uuid',orderId,money(credit.applied));
}
