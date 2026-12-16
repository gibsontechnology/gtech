CREATE TABLE IF NOT EXISTS order_fulfillment_events (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  order_id UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN (
    'placed', 'paid', 'processing', 'shipped', 'delivered', 'completed', 'cancelled', 'expired', 'payment_failed'
  )),
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  source TEXT NOT NULL CHECK (source IN ('customer', 'payment', 'staff', 'system', 'historical')),
  actor_id UUID REFERENCES users(id) ON DELETE SET NULL,
  tracking_number VARCHAR(255),
  shipping_carrier VARCHAR(100),
  UNIQUE (order_id, kind)
);

CREATE INDEX IF NOT EXISTS ix_order_fulfillment_events_timeline
  ON order_fulfillment_events (order_id, occurred_at, id);

INSERT INTO order_fulfillment_events (order_id, kind, occurred_at, source)
SELECT id, 'placed', created_at, 'historical' FROM orders WHERE created_at IS NOT NULL
ON CONFLICT (order_id, kind) DO NOTHING;

INSERT INTO order_fulfillment_events (order_id, kind, occurred_at, source, tracking_number, shipping_carrier)
SELECT id, 'shipped', shipped_at, 'historical', tracking_number, shipping_carrier
FROM orders WHERE shipped_at IS NOT NULL
ON CONFLICT (order_id, kind) DO NOTHING;

INSERT INTO order_fulfillment_events (order_id, kind, occurred_at, source)
SELECT id, 'delivered', delivered_at, 'historical' FROM orders WHERE delivered_at IS NOT NULL
ON CONFLICT (order_id, kind) DO NOTHING;
