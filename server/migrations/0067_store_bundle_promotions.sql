ALTER TABLE store_promotions ADD COLUMN IF NOT EXISTS required_products jsonb NOT NULL DEFAULT '[]'
  CHECK (jsonb_typeof(required_products)='array' AND jsonb_array_length(required_products)<=20);
