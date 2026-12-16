CREATE TABLE IF NOT EXISTS store_cart_reminders (
  user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  enabled boolean NOT NULL,
  queued_for timestamptz,
  sent_for timestamptz,
  updated_at timestamptz NOT NULL DEFAULT NOW()
);
