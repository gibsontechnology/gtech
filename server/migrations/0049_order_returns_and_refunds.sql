CREATE TABLE IF NOT EXISTS order_returns (
  id UUID PRIMARY KEY,
  order_id UUID NOT NULL REFERENCES orders(id) ON DELETE RESTRICT,
  order_item_id UUID NOT NULL REFERENCES order_items(id) ON DELETE RESTRICT,
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  reason VARCHAR(500) NOT NULL,
  status TEXT NOT NULL DEFAULT 'requested' CHECK (status IN ('requested','approved','rejected','received')),
  restocked_quantity INTEGER CHECK (restocked_quantity BETWEEN 0 AND quantity),
  requested_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  reviewed_at TIMESTAMPTZ,
  reviewed_by UUID REFERENCES users(id) ON DELETE SET NULL,
  received_at TIMESTAMPTZ,
  received_by UUID REFERENCES users(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS ix_order_returns_order ON order_returns (order_id, requested_at, id);
CREATE INDEX IF NOT EXISTS ix_order_returns_item ON order_returns (order_item_id) WHERE status <> 'rejected';

CREATE TABLE IF NOT EXISTS order_refunds (
  id UUID PRIMARY KEY,
  order_id UUID NOT NULL REFERENCES orders(id) ON DELETE RESTRICT,
  return_id UUID REFERENCES order_returns(id) ON DELETE RESTRICT,
  amount NUMERIC(10,2) NOT NULL CHECK (amount > 0),
  currency VARCHAR(3) NOT NULL,
  reason VARCHAR(500) NOT NULL,
  provider TEXT NOT NULL CHECK (provider IN ('stripe','paypal','momo')),
  status TEXT NOT NULL CHECK (status IN ('queued','pending','review','succeeded','failed')),
  provider_reference VARCHAR(255),
  provider_payment_id VARCHAR(255),
  requested_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  started_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0)
);
CREATE INDEX IF NOT EXISTS ix_order_refunds_order ON order_refunds (order_id, created_at, id);
CREATE UNIQUE INDEX IF NOT EXISTS ux_order_refunds_return
  ON order_refunds (return_id) WHERE return_id IS NOT NULL AND status <> 'failed';
CREATE UNIQUE INDEX IF NOT EXISTS ux_order_refunds_provider_reference
  ON order_refunds (provider, provider_reference) WHERE provider_reference IS NOT NULL;

ALTER TABLE order_inventory_movements ADD COLUMN IF NOT EXISTS return_id UUID
  REFERENCES order_returns(id) ON DELETE RESTRICT;
ALTER TABLE order_inventory_movements DROP CONSTRAINT IF EXISTS order_inventory_movements_kind_check;
ALTER TABLE order_inventory_movements DROP CONSTRAINT IF EXISTS order_inventory_movements_quantity_delta_check;
ALTER TABLE order_inventory_movements DROP CONSTRAINT IF EXISTS order_inventory_movements_check;
ALTER TABLE order_inventory_movements DROP CONSTRAINT IF EXISTS ck_order_inventory_movement_return;
ALTER TABLE order_inventory_movements ADD CONSTRAINT ck_order_inventory_movement_return CHECK (
  (kind = 'reserved' AND quantity_delta < 0 AND return_id IS NULL) OR
  (kind = 'released' AND quantity_delta > 0 AND return_id IS NULL) OR
  (kind = 'restocked' AND quantity_delta > 0 AND return_id IS NOT NULL)
);
DROP INDEX IF EXISTS ux_order_movements_base;
DROP INDEX IF EXISTS ux_order_movements_variant;
CREATE UNIQUE INDEX ux_order_movements_base
  ON order_inventory_movements (order_id, product_id, kind) WHERE variant_id IS NULL AND return_id IS NULL;
CREATE UNIQUE INDEX ux_order_movements_variant
  ON order_inventory_movements (order_id, variant_id, kind) WHERE variant_id IS NOT NULL AND return_id IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS ux_order_movements_return
  ON order_inventory_movements (return_id) WHERE return_id IS NOT NULL;

ALTER TABLE orders ADD COLUMN IF NOT EXISTS payment_currency VARCHAR(3);
