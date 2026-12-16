CREATE INDEX IF NOT EXISTS ix_products_public_search ON products USING GIN ((
  setweight(to_tsvector('english',COALESCE(name,'')), 'A') ||
  setweight(to_tsvector('english',COALESCE(description,'')), 'B')
)) WHERE is_active;

CREATE INDEX IF NOT EXISTS ix_products_public_name_prefix
  ON products (LOWER(name) text_pattern_ops) WHERE is_active;

CREATE INDEX IF NOT EXISTS ix_products_public_sku_prefix
  ON products (LOWER(sku) text_pattern_ops) WHERE is_active AND sku IS NOT NULL;

CREATE INDEX IF NOT EXISTS ix_variants_public_sku_prefix
  ON product_variants (LOWER(sku) text_pattern_ops) WHERE is_active;
