CREATE TABLE IF NOT EXISTS store_gift_cards (
  id uuid PRIMARY KEY,
  token_hash text NOT NULL UNIQUE,
  suffix text NOT NULL,
  amount_cents integer NOT NULL CHECK(amount_cents>0),
  currency varchar(3) NOT NULL,
  issued_by uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz,
  disabled_at timestamptz
);
CREATE TABLE IF NOT EXISTS order_gift_card_uses (
  order_id uuid PRIMARY KEY REFERENCES orders(id) ON DELETE RESTRICT,
  gift_card_id uuid NOT NULL REFERENCES store_gift_cards(id) ON DELETE RESTRICT,
  amount_cents integer NOT NULL CHECK(amount_cents>0),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ix_order_gift_card_uses_card ON order_gift_card_uses(gift_card_id, order_id);
ALTER TABLE orders ADD COLUMN IF NOT EXISTS gift_card_amount numeric(10,2) NOT NULL DEFAULT 0;
