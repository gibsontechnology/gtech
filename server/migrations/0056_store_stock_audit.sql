CREATE TABLE IF NOT EXISTS store_stock_audit (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  product_id uuid NOT NULL,
  variant_id uuid,
  stock_before integer,
  stock_after integer NOT NULL,
  reason text NOT NULL,
  actor_id uuid REFERENCES users(id) ON DELETE SET NULL,
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX IF NOT EXISTS ix_store_stock_audit_latest ON store_stock_audit(product_id, variant_id, id DESC);

CREATE OR REPLACE FUNCTION record_store_stock_audit() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  source_product uuid;
  source_variant uuid;
  previous integer;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    previous := OLD.stock_quantity;
    IF previous IS NOT DISTINCT FROM NEW.stock_quantity THEN RETURN NEW; END IF;
  END IF;
  IF TG_TABLE_NAME = 'products' THEN
    source_product := NEW.id;
  ELSE
    source_product := NEW.product_id;
    source_variant := NEW.id;
  END IF;
  INSERT INTO store_stock_audit(product_id,variant_id,stock_before,stock_after,reason,actor_id)
  VALUES(source_product,source_variant,previous,COALESCE(NEW.stock_quantity,0),
    COALESCE(NULLIF(current_setting('gtech.stock_reason',true),''),'Stock updated'),
    NULLIF(current_setting('gtech.stock_actor',true),'')::uuid);
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS gtech_product_stock_audit ON products;
CREATE TRIGGER gtech_product_stock_audit
  AFTER INSERT OR UPDATE OF stock_quantity ON products
  FOR EACH ROW EXECUTE FUNCTION record_store_stock_audit();
DROP TRIGGER IF EXISTS gtech_variant_stock_audit ON product_variants;
CREATE TRIGGER gtech_variant_stock_audit
  AFTER INSERT OR UPDATE OF stock_quantity ON product_variants
  FOR EACH ROW EXECUTE FUNCTION record_store_stock_audit();

INSERT INTO store_stock_audit(product_id,stock_after,reason)
SELECT p.id,COALESCE(p.stock_quantity,0),'Opening balance' FROM products p
WHERE NOT EXISTS (SELECT 1 FROM store_stock_audit a WHERE a.product_id=p.id AND a.variant_id IS NULL);
INSERT INTO store_stock_audit(product_id,variant_id,stock_after,reason)
SELECT v.product_id,v.id,v.stock_quantity,'Opening balance' FROM product_variants v
WHERE NOT EXISTS (SELECT 1 FROM store_stock_audit a WHERE a.product_id=v.product_id AND a.variant_id=v.id);
