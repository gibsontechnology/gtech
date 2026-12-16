CREATE TABLE IF NOT EXISTS store_product_views (
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  product_id UUID NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  viewed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, product_id)
);
CREATE INDEX IF NOT EXISTS ix_store_product_views_recent
  ON store_product_views (user_id, viewed_at DESC, product_id);
CREATE INDEX IF NOT EXISTS ix_store_product_views_expiration
  ON store_product_views (viewed_at);
CREATE INDEX IF NOT EXISTS ix_store_related_category
  ON products (category_id) WHERE is_active;
CREATE INDEX IF NOT EXISTS ix_store_related_brand
  ON products (LOWER(BTRIM(brand))) WHERE is_active;
