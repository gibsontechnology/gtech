ALTER TABLE orders ADD COLUMN IF NOT EXISTS payment_review_required boolean NOT NULL DEFAULT false;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS payment_review_reason text;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS payment_reviewed_at timestamptz;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS payment_reviewer uuid REFERENCES users(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS ix_orders_payment_review ON orders(created_at,id)
  WHERE payment_review_required AND payment_reviewed_at IS NULL;
