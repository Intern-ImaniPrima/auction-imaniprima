ALTER TABLE "assets" ADD COLUMN "total_quantity" INTEGER NOT NULL DEFAULT 1,
  ADD CONSTRAINT "assets_positive_quantity" CHECK ("total_quantity" BETWEEN 1 AND 10000);
ALTER TABLE "asset_availabilities"
  ADD COLUMN "quantity" INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN "pooled_reservation" BOOLEAN NOT NULL DEFAULT false,
  ADD CONSTRAINT "availability_positive_quantity" CHECK ("quantity" BETWEEN 1 AND 10000),
  ADD CONSTRAINT "availability_pool_state" CHECK (NOT "pooled_reservation" OR "status" IN ('RESERVED', 'CANCELLED'));
ALTER TABLE "rental_orders" ADD COLUMN "quantity" INTEGER NOT NULL DEFAULT 1,
  ADD CONSTRAINT "rental_positive_quantity" CHECK ("quantity" BETWEEN 1 AND 10000);
ALTER TABLE "service_requests" ADD COLUMN "quantity" INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN "max_quantity" INTEGER,
  ADD CONSTRAINT "request_quantity_bounds" CHECK ("quantity" BETWEEN 1 AND 10000 AND
    ("max_quantity" IS NULL OR "max_quantity" BETWEEN "quantity" AND 10000));
ALTER TABLE "bids" ADD COLUMN "quantity" INTEGER NOT NULL DEFAULT 1,
  ADD CONSTRAINT "bid_positive_quantity" CHECK ("quantity" BETWEEN 1 AND 10000);
ALTER TABLE "orders" ADD COLUMN "quantity" INTEGER NOT NULL DEFAULT 1,
  ADD CONSTRAINT "order_positive_quantity" CHECK ("quantity" BETWEEN 1 AND 10000);

-- Exclusive legacy windows retain their existing exclusion protection. Pooled
-- commitments coexist with supply windows and are bounded by the trigger below.
ALTER TABLE "asset_availabilities" DROP CONSTRAINT "asset_availabilities_no_active_schedule_overlap";
ALTER TABLE "asset_availabilities" ADD CONSTRAINT "asset_availabilities_no_active_schedule_overlap"
  EXCLUDE USING GIST ("asset_id" WITH =, tsrange("start_at", "end_at", '[)') WITH &&)
  WHERE (NOT "pooled_reservation" AND "status" IN ('AVAILABLE', 'RESERVED', 'BLOCKED'));

CREATE INDEX "asset_availabilities_capacity_idx" ON "asset_availabilities" ("asset_id", "start_at", "end_at")
  WHERE "status" = 'RESERVED';

CREATE FUNCTION check_rental_inventory_capacity() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE capacity INTEGER; peak BIGINT;
BEGIN
  SELECT total_quantity INTO capacity FROM assets WHERE id = NEW.asset_id FOR UPDATE;
  IF NEW.status = 'RESERVED' THEN
    IF EXISTS (SELECT 1 FROM asset_availabilities
      WHERE asset_id = NEW.asset_id AND status = 'BLOCKED'
      AND start_at < NEW.end_at AND end_at > NEW.start_at) THEN
      RAISE EXCEPTION 'rental_inventory_capacity: blocked interval' USING ERRCODE = '23514';
    END IF;
    SELECT COALESCE(MAX(used), 0) INTO peak FROM (
      SELECT SUM(delta) OVER (ORDER BY at) AS used FROM (
        SELECT at, SUM(delta) AS delta FROM (
          SELECT GREATEST(start_at, NEW.start_at) AS at, quantity::BIGINT AS delta
          FROM asset_availabilities WHERE asset_id = NEW.asset_id AND status = 'RESERVED'
            AND start_at < NEW.end_at AND end_at > NEW.start_at
          UNION ALL
          SELECT LEAST(end_at, NEW.end_at), -quantity::BIGINT
          FROM asset_availabilities WHERE asset_id = NEW.asset_id AND status = 'RESERVED'
            AND start_at < NEW.end_at AND end_at > NEW.start_at
        ) events GROUP BY at
      ) grouped
    ) usage;
    IF peak > capacity THEN
      RAISE EXCEPTION 'rental_inventory_capacity: insufficient units' USING ERRCODE = '23514';
    END IF;
  ELSIF NEW.status = 'BLOCKED' AND EXISTS (
    SELECT 1 FROM asset_availabilities WHERE asset_id = NEW.asset_id AND status = 'RESERVED'
      AND start_at < NEW.end_at AND end_at > NEW.start_at
  ) THEN
    RAISE EXCEPTION 'rental_inventory_capacity: committed interval cannot be blocked' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER rental_inventory_capacity AFTER INSERT OR UPDATE ON asset_availabilities
  FOR EACH ROW EXECUTE FUNCTION check_rental_inventory_capacity();

CREATE FUNCTION check_rental_inventory_reduction() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE peak BIGINT;
BEGIN
  IF NEW.total_quantity < OLD.total_quantity THEN
    IF NEW.total_quantity = 1 AND EXISTS (
      SELECT 1 FROM asset_availabilities WHERE asset_id = NEW.id AND status = 'RESERVED'
        AND pooled_reservation AND end_at > CURRENT_TIMESTAMP
    ) THEN
      RAISE EXCEPTION 'rental_inventory_capacity: pooled commitments still active' USING ERRCODE = '23514';
    END IF;
    SELECT COALESCE(MAX(used), 0) INTO peak FROM (
      SELECT SUM(delta) OVER (ORDER BY at) AS used FROM (
        SELECT at, SUM(delta) AS delta FROM (
          SELECT GREATEST(start_at, CURRENT_TIMESTAMP) AS at, quantity::BIGINT AS delta
          FROM asset_availabilities WHERE asset_id = NEW.id AND status = 'RESERVED' AND end_at > CURRENT_TIMESTAMP
          UNION ALL
          SELECT end_at, -quantity::BIGINT FROM asset_availabilities
          WHERE asset_id = NEW.id AND status = 'RESERVED' AND end_at > CURRENT_TIMESTAMP
        ) events GROUP BY at
      ) grouped
    ) usage;
    IF peak > NEW.total_quantity THEN
      RAISE EXCEPTION 'rental_inventory_capacity: reduction invalidates commitments' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER rental_inventory_reduction BEFORE UPDATE OF total_quantity ON assets
  FOR EACH ROW EXECUTE FUNCTION check_rental_inventory_reduction();
