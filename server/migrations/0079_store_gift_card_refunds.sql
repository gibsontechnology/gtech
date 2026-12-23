ALTER TABLE order_refunds DROP CONSTRAINT IF EXISTS order_refunds_provider_check;
ALTER TABLE order_refunds ADD CONSTRAINT order_refunds_provider_check
  CHECK (provider IN ('stripe','paypal','momo','gift_card'));

DROP INDEX IF EXISTS ux_order_refunds_return;
CREATE UNIQUE INDEX IF NOT EXISTS ux_order_refunds_return
  ON order_refunds(return_id) WHERE return_id IS NOT NULL AND status<>'failed' AND provider<>'gift_card';
CREATE UNIQUE INDEX IF NOT EXISTS ux_order_refunds_gift_return
  ON order_refunds(return_id) WHERE return_id IS NOT NULL AND provider='gift_card';
