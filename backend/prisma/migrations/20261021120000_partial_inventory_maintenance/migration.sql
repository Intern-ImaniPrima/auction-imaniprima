CREATE TYPE "InventoryMaintenanceStatus" AS ENUM ('ACTIVE', 'CANCELLED');
CREATE TABLE "inventory_maintenance" (
  "id" UUID NOT NULL PRIMARY KEY,
  "asset_id" UUID NOT NULL REFERENCES assets(id) ON DELETE CASCADE ON UPDATE CASCADE,
  "client_request_id" UUID NOT NULL,
  "status" "InventoryMaintenanceStatus" NOT NULL DEFAULT 'ACTIVE',
  "quantity" INTEGER NOT NULL CHECK (quantity BETWEEN 1 AND 10000),
  "start_at" TIMESTAMP(3) NOT NULL,
  "end_at" TIMESTAMP(3) NOT NULL,
  "reason" VARCHAR(500) NOT NULL CHECK (char_length(reason) BETWEEN 10 AND 500),
  "created_by_id" UUID REFERENCES users(id) ON DELETE SET NULL ON UPDATE CASCADE,
  "cancelled_by_id" UUID REFERENCES users(id) ON DELETE SET NULL ON UPDATE CASCADE,
  "cancelled_at" TIMESTAMP(3),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "inventory_maintenance_interval" CHECK (end_at > start_at),
  CONSTRAINT "inventory_maintenance_state" CHECK (
    (status = 'ACTIVE' AND cancelled_at IS NULL AND cancelled_by_id IS NULL)
    OR (status = 'CANCELLED' AND cancelled_at IS NOT NULL))
);
CREATE UNIQUE INDEX "inventory_maintenance_asset_id_client_request_id_key"
  ON inventory_maintenance(asset_id, client_request_id);
CREATE INDEX "inventory_maintenance_asset_id_status_start_at_end_at_idx"
  ON inventory_maintenance(asset_id, status, start_at, end_at);

-- One continuous-capacity calculation for bookings, maintenance and stock reductions.
CREATE FUNCTION rental_inventory_peak(asset UUID, begins TIMESTAMP, ends TIMESTAMP) RETURNS BIGINT
LANGUAGE sql AS $$
  WITH occupied AS (
    SELECT start_at, end_at, quantity FROM asset_availabilities
      WHERE asset_id = asset AND status = 'RESERVED' AND start_at < ends AND end_at > begins
    UNION ALL
    SELECT start_at, end_at, quantity FROM inventory_maintenance
      WHERE asset_id = asset AND status = 'ACTIVE' AND start_at < ends AND end_at > begins
  ), events AS (
    SELECT GREATEST(start_at, begins) AS at, quantity::BIGINT AS delta FROM occupied
    UNION ALL SELECT LEAST(end_at, ends), -quantity::BIGINT FROM occupied
  ), grouped AS (SELECT at, SUM(delta) AS delta FROM events GROUP BY at),
  usage AS (SELECT SUM(delta) OVER (ORDER BY at) AS used FROM grouped)
  SELECT COALESCE(MAX(used), 0)::BIGINT FROM usage
$$;

CREATE FUNCTION check_inventory_maintenance() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE capacity INTEGER;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.asset_id IS DISTINCT FROM OLD.asset_id
      OR NEW.client_request_id IS DISTINCT FROM OLD.client_request_id
      OR NEW.quantity IS DISTINCT FROM OLD.quantity
      OR NEW.start_at IS DISTINCT FROM OLD.start_at OR NEW.end_at IS DISTINCT FROM OLD.end_at
      OR NEW.reason IS DISTINCT FROM OLD.reason OR NEW.created_at IS DISTINCT FROM OLD.created_at
      OR (NEW.created_by_id IS DISTINCT FROM OLD.created_by_id AND NEW.created_by_id IS NOT NULL)
      OR (OLD.status = 'CANCELLED' AND (NEW.status <> 'CANCELLED'
        OR NEW.cancelled_at IS DISTINCT FROM OLD.cancelled_at
        OR (NEW.cancelled_by_id IS DISTINCT FROM OLD.cancelled_by_id AND NEW.cancelled_by_id IS NOT NULL))) THEN
      RAISE EXCEPTION 'rental_inventory_capacity: maintenance is immutable; cancel and recreate' USING ERRCODE = '23514';
    END IF;
  END IF;
  SELECT total_quantity INTO capacity FROM assets WHERE id = NEW.asset_id FOR UPDATE;
  IF NEW.status = 'ACTIVE' AND rental_inventory_peak(NEW.asset_id, NEW.start_at, NEW.end_at) > capacity THEN
    RAISE EXCEPTION 'rental_inventory_capacity: maintenance invalidates commitments' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER inventory_maintenance_capacity AFTER INSERT OR UPDATE ON inventory_maintenance
  FOR EACH ROW EXECUTE FUNCTION check_inventory_maintenance();

CREATE OR REPLACE FUNCTION check_rental_inventory_capacity() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE capacity INTEGER;
BEGIN
  SELECT total_quantity INTO capacity FROM assets WHERE id = NEW.asset_id FOR UPDATE;
  IF NEW.status = 'RESERVED' THEN
    IF EXISTS (SELECT 1 FROM asset_availabilities WHERE asset_id = NEW.asset_id AND status = 'BLOCKED'
      AND start_at < NEW.end_at AND end_at > NEW.start_at) THEN
      RAISE EXCEPTION 'rental_inventory_capacity: blocked interval' USING ERRCODE = '23514';
    END IF;
    IF rental_inventory_peak(NEW.asset_id, NEW.start_at, NEW.end_at) > capacity THEN
      RAISE EXCEPTION 'rental_inventory_capacity: insufficient units including maintenance' USING ERRCODE = '23514';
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

CREATE OR REPLACE FUNCTION check_rental_inventory_reduction() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.total_quantity < OLD.total_quantity THEN
    IF NEW.total_quantity = 1 AND EXISTS (SELECT 1 FROM asset_availabilities
      WHERE asset_id = NEW.id AND status = 'RESERVED' AND pooled_reservation AND end_at > CURRENT_TIMESTAMP) THEN
      RAISE EXCEPTION 'rental_inventory_capacity: pooled commitments still active' USING ERRCODE = '23514';
    END IF;
    IF rental_inventory_peak(NEW.id, CURRENT_TIMESTAMP::TIMESTAMP, '9999-01-01'::TIMESTAMP) > NEW.total_quantity THEN
      RAISE EXCEPTION 'rental_inventory_capacity: reduction invalidates commitments or maintenance' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
