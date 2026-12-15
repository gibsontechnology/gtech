CREATE TABLE IF NOT EXISTS order_inventory_movements (
  id UUID PRIMARY KEY,
  order_id UUID NOT NULL,
  product_id UUID NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('reserved', 'released')),
  quantity_delta INTEGER NOT NULL CHECK (
    (kind = 'reserved' AND quantity_delta < 0) OR
    (kind = 'released' AND quantity_delta > 0)
  ),
  stock_after INTEGER NOT NULL CHECK (stock_after >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (order_id, product_id, kind)
);

CREATE INDEX IF NOT EXISTS ix_order_inventory_movements_product
  ON order_inventory_movements (product_id, created_at DESC, id);
