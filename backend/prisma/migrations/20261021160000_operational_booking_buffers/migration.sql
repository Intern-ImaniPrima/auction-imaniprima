ALTER TABLE assets ADD COLUMN buffer_before_minutes INTEGER NOT NULL DEFAULT 0 CHECK (buffer_before_minutes BETWEEN 0 AND 10080),
  ADD COLUMN buffer_after_minutes INTEGER NOT NULL DEFAULT 0 CHECK (buffer_after_minutes BETWEEN 0 AND 10080);
ALTER TABLE asset_availabilities
  ADD COLUMN buffer_before_minutes INTEGER NOT NULL DEFAULT 0 CHECK (buffer_before_minutes BETWEEN 0 AND 10080),
  ADD COLUMN buffer_after_minutes INTEGER NOT NULL DEFAULT 0 CHECK (buffer_after_minutes BETWEEN 0 AND 10080),
  ADD COLUMN occupied_start_at TIMESTAMP(3) GENERATED ALWAYS AS (start_at - buffer_before_minutes * INTERVAL '1 minute') STORED,
  ADD COLUMN occupied_end_at TIMESTAMP(3) GENERATED ALWAYS AS (end_at + buffer_after_minutes * INTERVAL '1 minute') STORED;
CREATE INDEX asset_availabilities_occupied_capacity_idx ON asset_availabilities(asset_id, occupied_start_at, occupied_end_at) WHERE status = 'RESERVED';

CREATE FUNCTION freeze_booking_buffer() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.status = 'RESERVED' THEN
    IF NEW.buffer_before_minutes <> OLD.buffer_before_minutes OR NEW.buffer_after_minutes <> OLD.buffer_after_minutes THEN
      RAISE EXCEPTION 'rental_inventory_capacity: booked buffer is immutable' USING ERRCODE = '23514';
    END IF;
  ELSIF NEW.status = 'RESERVED' THEN
    SELECT buffer_before_minutes, buffer_after_minutes INTO NEW.buffer_before_minutes, NEW.buffer_after_minutes
      FROM assets WHERE id = NEW.asset_id FOR UPDATE;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER a_freeze_booking_buffer BEFORE INSERT OR UPDATE ON asset_availabilities FOR EACH ROW EXECUTE FUNCTION freeze_booking_buffer();

CREATE OR REPLACE FUNCTION rental_inventory_peak(asset UUID, begins TIMESTAMP, ends TIMESTAMP) RETURNS BIGINT
LANGUAGE sql AS $$
  WITH members AS (SELECT rental_inventory_members(asset) AS id), occupied AS (
    SELECT occupied_start_at AS start_at, occupied_end_at AS end_at, quantity FROM asset_availabilities
      WHERE asset_id IN (SELECT id FROM members) AND status = 'RESERVED' AND occupied_start_at < ends AND occupied_end_at > begins
    UNION ALL
    SELECT start_at, end_at, quantity FROM inventory_maintenance
      WHERE asset_id IN (SELECT id FROM members) AND status = 'ACTIVE' AND start_at < ends AND end_at > begins
  ), events AS (
    SELECT GREATEST(start_at, begins) AS at, quantity::BIGINT AS delta FROM occupied
    UNION ALL SELECT LEAST(end_at, ends), -quantity::BIGINT FROM occupied
  ), grouped AS (SELECT at, SUM(delta) AS delta FROM events GROUP BY at),
  usage AS (SELECT SUM(delta) OVER (ORDER BY at) AS used FROM grouped)
  SELECT COALESCE(MAX(used), 0)::BIGINT FROM usage
$$;

CREATE OR REPLACE FUNCTION check_rental_inventory_capacity() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE capacity INTEGER;
BEGIN
  SELECT total_quantity INTO capacity FROM assets WHERE id = NEW.asset_id FOR UPDATE;
  IF NEW.status = 'RESERVED' THEN
    IF EXISTS (SELECT 1 FROM asset_availabilities WHERE asset_id = NEW.asset_id AND status = 'BLOCKED'
      AND start_at < NEW.occupied_end_at AND end_at > NEW.occupied_start_at) THEN
      RAISE EXCEPTION 'rental_inventory_capacity: operational interval blocked' USING ERRCODE = '23514';
    END IF;
    IF rental_inventory_peak(NEW.asset_id, NEW.occupied_start_at, NEW.occupied_end_at) > capacity THEN
      RAISE EXCEPTION 'rental_inventory_capacity: insufficient operational capacity' USING ERRCODE = '23514';
    END IF;
  ELSIF NEW.status = 'BLOCKED' AND EXISTS (SELECT 1 FROM asset_availabilities
    WHERE asset_id = NEW.asset_id AND status = 'RESERVED' AND occupied_start_at < NEW.end_at AND occupied_end_at > NEW.start_at) THEN
    RAISE EXCEPTION 'rental_inventory_capacity: operational commitment cannot be blocked' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION check_shared_inventory_capacity() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE pool UUID; capacity INTEGER; begins TIMESTAMP; ends TIMESTAMP;
BEGIN
  SELECT inventory_pool_id INTO pool FROM assets WHERE id = NEW.asset_id;
  IF pool IS NULL THEN RETURN NEW; END IF;
  SELECT total_quantity INTO capacity FROM inventory_pools WHERE id = pool FOR UPDATE;
  begins := NEW.start_at; ends := NEW.end_at;
  IF TG_TABLE_NAME = 'asset_availabilities' AND NEW.status::TEXT = 'RESERVED' THEN
    begins := NEW.occupied_start_at; ends := NEW.occupied_end_at;
  END IF;
  IF (TG_TABLE_NAME = 'asset_availabilities' AND NEW.status::TEXT = 'RESERVED')
    OR (TG_TABLE_NAME = 'inventory_maintenance' AND NEW.status::TEXT = 'ACTIVE') THEN
    IF rental_inventory_peak(NEW.asset_id, begins, ends) > capacity THEN
      RAISE EXCEPTION 'rental_inventory_capacity: shared operational stock exhausted' USING ERRCODE = '23514';
    END IF;
  END IF;
  IF TG_TABLE_NAME = 'asset_availabilities' THEN
    IF NEW.status::TEXT = 'RESERVED' AND EXISTS (SELECT 1 FROM asset_availabilities
      WHERE asset_id IN (SELECT rental_inventory_members(NEW.asset_id)) AND status = 'BLOCKED'
        AND start_at < ends AND end_at > begins) THEN
      RAISE EXCEPTION 'rental_inventory_capacity: shared operational supply blocked' USING ERRCODE = '23514';
    ELSIF NEW.status::TEXT = 'BLOCKED' AND EXISTS (SELECT 1 FROM asset_availabilities
      WHERE asset_id IN (SELECT rental_inventory_members(NEW.asset_id)) AND status = 'RESERVED'
        AND occupied_start_at < ends AND occupied_end_at > begins) THEN
      RAISE EXCEPTION 'rental_inventory_capacity: shared operational commitment cannot be blocked' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION validate_shared_inventory_link() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.inventory_pool_id IS NOT NULL THEN
    IF rental_inventory_peak(NEW.id, CURRENT_TIMESTAMP::TIMESTAMP, '9999-01-01'::TIMESTAMP) > NEW.total_quantity
      OR EXISTS (SELECT 1 FROM asset_availabilities b JOIN asset_availabilities r
        ON r.asset_id IN (SELECT rental_inventory_members(NEW.id)) AND r.status = 'RESERVED'
          AND r.occupied_start_at < b.end_at AND r.occupied_end_at > b.start_at
        WHERE b.asset_id IN (SELECT rental_inventory_members(NEW.id)) AND b.status = 'BLOCKED'
          AND r.occupied_end_at > CURRENT_TIMESTAMP AND b.end_at > CURRENT_TIMESTAMP) THEN
      RAISE EXCEPTION 'rental_inventory_capacity: linking invalidates operational commitments' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
