CREATE TABLE IF NOT EXISTS product_variants (
  id UUID PRIMARY KEY,
  product_id UUID NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  sku VARCHAR(100) NOT NULL,
  title VARCHAR(120) NOT NULL,
  price NUMERIC(10,2) CHECK (price >= 0),
  stock_quantity INTEGER NOT NULL CHECK (stock_quantity >= 0),
  revision INTEGER NOT NULL DEFAULT 0,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (product_id, id)
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_product_variants_sku ON product_variants (LOWER(sku));

ALTER TABLE cart_items ADD COLUMN IF NOT EXISTS variant_id UUID
  REFERENCES product_variants(id) ON DELETE CASCADE;
ALTER TABLE order_items ADD COLUMN IF NOT EXISTS variant_id UUID;
ALTER TABLE order_items ADD COLUMN IF NOT EXISTS variant_title VARCHAR(120);
ALTER TABLE order_items ADD COLUMN IF NOT EXISTS sku VARCHAR(100);
ALTER TABLE order_inventory_movements ADD COLUMN IF NOT EXISTS variant_id UUID;
ALTER TABLE order_inventory_movements
  DROP CONSTRAINT IF EXISTS order_inventory_movements_order_id_product_id_kind_key;
CREATE UNIQUE INDEX IF NOT EXISTS ux_order_movements_base
  ON order_inventory_movements (order_id, product_id, kind) WHERE variant_id IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS ux_order_movements_variant
  ON order_inventory_movements (order_id, variant_id, kind) WHERE variant_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS shipping_rates (
  id UUID PRIMARY KEY,
  country VARCHAR(80) NOT NULL,
  city VARCHAR(100) NOT NULL DEFAULT '',
  service VARCHAR(100) NOT NULL,
  amount NUMERIC(10,2) NOT NULL CHECK (amount >= 0),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_shipping_rates_destination_service
  ON shipping_rates (LOWER(country), LOWER(city), LOWER(service));

ALTER TABLE orders ADD COLUMN IF NOT EXISTS shipping_amount NUMERIC(10,2) NOT NULL DEFAULT 0
  CHECK (shipping_amount >= 0);
ALTER TABLE orders ADD COLUMN IF NOT EXISTS shipping_method JSONB;
