CREATE TABLE IF NOT EXISTS store_promotions (
  id UUID PRIMARY KEY,
  name VARCHAR(120) NOT NULL,
  code VARCHAR(40) CHECK (code IS NULL OR code ~ '^[A-Z0-9-]{3,40}$'),
  discount_type TEXT NOT NULL CHECK (discount_type IN ('percent','fixed')),
  discount_value NUMERIC(10,2) NOT NULL CHECK (discount_value > 0),
  minimum_subtotal NUMERIC(10,2) NOT NULL DEFAULT 0 CHECK (minimum_subtotal >= 0),
  starts_at TIMESTAMPTZ,
  ends_at TIMESTAMPTZ,
  max_uses INTEGER CHECK (max_uses > 0),
  max_uses_per_customer INTEGER CHECK (max_uses_per_customer > 0),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (discount_type <> 'percent' OR discount_value <= 100),
  CHECK (starts_at IS NULL OR ends_at IS NULL OR starts_at < ends_at)
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_store_promotion_code ON store_promotions (code) WHERE code IS NOT NULL;

ALTER TABLE orders ADD COLUMN IF NOT EXISTS promotion_id UUID REFERENCES store_promotions(id) ON DELETE RESTRICT;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS promotion JSONB;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS discount_amount NUMERIC(10,2) NOT NULL DEFAULT 0 CHECK (discount_amount >= 0);
CREATE INDEX IF NOT EXISTS ix_orders_promotion_usage ON orders (promotion_id, user_id)
  WHERE promotion_id IS NOT NULL AND status <> 'cancelled';
ALTER TABLE order_items ADD COLUMN IF NOT EXISTS discount_amount NUMERIC(10,2) NOT NULL DEFAULT 0 CHECK (discount_amount >= 0);
