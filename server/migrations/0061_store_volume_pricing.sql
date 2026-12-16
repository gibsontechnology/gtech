ALTER TABLE store_promotions ADD COLUMN IF NOT EXISTS minimum_units integer
  CHECK (minimum_units BETWEEN 1 AND 10000);
