CREATE TABLE IF NOT EXISTS store_referral_codes (
  owner_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  code text NOT NULL UNIQUE
);
CREATE TABLE IF NOT EXISTS store_referrals (
  buyer_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  owner_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  order_id uuid UNIQUE REFERENCES orders(id) ON DELETE RESTRICT,
  claimed_at timestamptz NOT NULL DEFAULT now(),
  rewarded_at timestamptz,
  CHECK(buyer_id<>owner_id)
);
ALTER TABLE store_gift_cards ADD COLUMN IF NOT EXISTS owner_id uuid REFERENCES users(id) ON DELETE RESTRICT;
ALTER TABLE store_gift_cards ADD COLUMN IF NOT EXISTS referral_buyer_id uuid UNIQUE REFERENCES store_referrals(buyer_id) ON DELETE RESTRICT;
