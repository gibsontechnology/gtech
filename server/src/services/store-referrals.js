import { createHmac, randomBytes } from 'node:crypto';
import { config } from '../config.js';
import { HttpError } from '../lib/http-error.js';
import { prisma } from '../lib/prisma.js';
import { giftCardRemaining, issueGiftCard } from './store-gift-cards.js';

function rewardCode(ownerId,buyerId) {
  return createHmac('sha256',config.STORE_REFERRAL_SIGNING_KEY||config.SECRET_KEY).update(`store-referral:${ownerId}:${buyerId}`).digest('hex').slice(0,32).toUpperCase();
}

export async function referralAccount(userId) {
  const [profile] = await prisma.$queryRawUnsafe(
    `INSERT INTO store_referral_codes(owner_id,code) VALUES($1::uuid,$2)
     ON CONFLICT(owner_id) DO UPDATE SET owner_id=EXCLUDED.owner_id RETURNING code`,
    userId,randomBytes(12).toString('hex').toUpperCase(),
  );
  const [stats] = await prisma.$queryRawUnsafe(
    `SELECT count(*)::int invited,count(*) FILTER(WHERE rewarded_at IS NOT NULL)::int rewarded
     FROM store_referrals WHERE owner_id=$1::uuid`,userId,
  );
  const cards=await prisma.$queryRawUnsafe(
    `SELECT g.referral_buyer_id,g.suffix,g.currency,g.amount_cents FROM store_gift_cards g
     WHERE g.owner_id=$1::uuid AND g.referral_buyer_id IS NOT NULL AND g.disabled_at IS NULL
     AND (${giftCardRemaining})>0
     ORDER BY g.created_at DESC LIMIT 100`,userId,
  );
  const available=cards.map(({referral_buyer_id,...card})=>({...card,code:rewardCode(userId,referral_buyer_id)}))
    .filter(card=>card.code.endsWith(card.suffix));
  return {...profile,...stats,available,reward_cents:config.STORE_REFERRAL_REWARD_CENTS,currency:config.PAYMENT_CURRENCY};
}

export function claimReferral(userId,code) {
  if (!config.STORE_REFERRAL_REWARD_CENTS) throw new HttpError(409,'The referral program is currently closed.');
  return prisma.$transaction(async tx => {
    await tx.$queryRawUnsafe('SELECT pg_advisory_xact_lock(hashtextextended($1,0))::text',`store-cart:${userId}`);
    const [referral]=await tx.$queryRawUnsafe(
      `INSERT INTO store_referrals(buyer_id,owner_id)
       SELECT $1::uuid,c.owner_id FROM store_referral_codes c WHERE c.code=$2 AND c.owner_id<>$1::uuid
       AND NOT EXISTS(SELECT 1 FROM orders WHERE user_id=$1::uuid AND status<>'cancelled')
       ON CONFLICT(buyer_id) DO NOTHING RETURNING claimed_at`,userId,code,
    );
    if (!referral) throw new HttpError(409,'This referral is unavailable for your account.');
    return referral;
  });
}

export function approveReferralReward(orderId,actorId) {
  if (!config.STORE_REFERRAL_REWARD_CENTS) throw new HttpError(409,'The referral program is currently closed.');
  return prisma.$transaction(async tx => {
    const [referral]=await tx.$queryRawUnsafe(
      `SELECT r.buyer_id,r.owner_id,r.rewarded_at FROM orders o JOIN store_referrals r ON r.buyer_id=o.user_id
       WHERE o.id=$1::uuid AND o.payment_status='completed' AND o.status IN ('delivered','completed')
       AND COALESCE(o.payment_currency,$2)=$2 AND o.total >= ($3::numeric/100)
       AND NOT EXISTS(SELECT 1 FROM order_refunds f WHERE f.order_id=o.id AND f.status<>'failed')
       AND NOT EXISTS(SELECT 1 FROM orders first_order WHERE first_order.user_id=o.user_id
         AND first_order.payment_status IN ('completed','refunded')
         AND (first_order.created_at,first_order.id)<(o.created_at,o.id))
       FOR UPDATE OF r,o`,orderId,config.PAYMENT_CURRENCY,config.STORE_REFERRAL_REWARD_CENTS,
    );
    if (!referral || referral.rewarded_at) throw new HttpError(409,'This order has no unissued referral reward.');
    const card=await issueGiftCard(actorId,config.STORE_REFERRAL_REWARD_CENTS,null,{
      db:tx,ownerId:referral.owner_id,referralBuyerId:referral.buyer_id,code:rewardCode(referral.owner_id,referral.buyer_id),
    });
    await tx.$executeRawUnsafe(
      'UPDATE store_referrals SET order_id=$2::uuid,rewarded_at=NOW() WHERE buyer_id=$1::uuid',referral.buyer_id,orderId,
    );
    return {issued:true,amount_cents:card.amount_cents};
  });
}
