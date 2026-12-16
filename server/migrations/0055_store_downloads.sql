CREATE TABLE IF NOT EXISTS store_download_files (
  id uuid PRIMARY KEY,
  product_id uuid NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
  filename text NOT NULL,
  size_bytes integer NOT NULL CHECK (size_bytes BETWEEN 1 AND 10485760),
  content bytea NOT NULL CHECK (octet_length(content) = size_bytes),
  created_by uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  available_to_new_orders boolean NOT NULL DEFAULT true
);
CREATE INDEX IF NOT EXISTS ix_store_download_files_product ON store_download_files(product_id, created_at);

CREATE TABLE IF NOT EXISTS order_download_files (
  order_item_id uuid NOT NULL REFERENCES order_items(id) ON DELETE CASCADE,
  file_id uuid NOT NULL REFERENCES store_download_files(id) ON DELETE RESTRICT,
  PRIMARY KEY(order_item_id, file_id)
);
