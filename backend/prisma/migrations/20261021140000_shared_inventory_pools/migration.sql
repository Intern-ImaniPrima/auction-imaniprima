CREATE TABLE inventory_pools (
  id UUID PRIMARY KEY,
  owner_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  physical_reference VARCHAR(64) NOT NULL CHECK (physical_reference ~ '^[A-Z0-9][A-Z0-9._:-]{1,63}$'),
  name VARCHAR(160) NOT NULL CHECK (char_length(name) BETWEEN 2 AND 160),
  total_quantity INTEGER NOT NULL CHECK (total_quantity BETWEEN 1 AND 10000),
  created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP(3) NOT NULL
);
CREATE UNIQUE INDEX inventory_pools_owner_id_physical_reference_key ON inventory_pools(owner_id, physical_reference);
ALTER TABLE assets ADD COLUMN inventory_pool_id UUID REFERENCES inventory_pools(id) ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE INDEX assets_inventory_pool_id_idx ON assets(inventory_pool_id);

CREATE FUNCTION rental_inventory_members(target UUID) RETURNS SETOF UUID LANGUAGE sql STABLE AS $$
  SELECT member.id FROM assets source JOIN assets member ON
    (member.id = source.id OR (source.inventory_pool_id IS NOT NULL AND member.inventory_pool_id = source.inventory_pool_id))
  WHERE source.id = target
$$;

CREATE OR REPLACE FUNCTION rental_inventory_peak(asset UUID, begins TIMESTAMP, ends TIMESTAMP) RETURNS BIGINT
LANGUAGE sql AS $$
  WITH members AS (SELECT rental_inventory_members(asset) AS id), occupied AS (
    SELECT start_at, end_at, quantity FROM asset_availabilities
      WHERE asset_id IN (SELECT id FROM members) AND status = 'RESERVED' AND start_at < ends AND end_at > begins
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

CREATE FUNCTION check_shared_inventory_capacity() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE pool UUID; capacity INTEGER;
BEGIN
  SELECT inventory_pool_id INTO pool FROM assets WHERE id = NEW.asset_id;
  IF pool IS NULL THEN RETURN NEW; END IF;
  SELECT total_quantity INTO capacity FROM inventory_pools WHERE id = pool FOR UPDATE;
  IF (TG_TABLE_NAME = 'asset_availabilities' AND NEW.status::TEXT = 'RESERVED')
    OR (TG_TABLE_NAME = 'inventory_maintenance' AND NEW.status::TEXT = 'ACTIVE') THEN
    IF rental_inventory_peak(NEW.asset_id, NEW.start_at, NEW.end_at) > capacity THEN
      RAISE EXCEPTION 'rental_inventory_capacity: shared physical stock exhausted' USING ERRCODE = '23514';
    END IF;
  END IF;
  IF TG_TABLE_NAME = 'asset_availabilities' THEN
    IF NEW.status::TEXT = 'RESERVED' AND EXISTS (
      SELECT 1 FROM asset_availabilities WHERE asset_id IN (SELECT rental_inventory_members(NEW.asset_id))
        AND status = 'BLOCKED' AND start_at < NEW.end_at AND end_at > NEW.start_at
    ) THEN
      RAISE EXCEPTION 'rental_inventory_capacity: shared supply is blocked' USING ERRCODE = '23514';
    ELSIF NEW.status::TEXT = 'BLOCKED' AND EXISTS (
      SELECT 1 FROM asset_availabilities WHERE asset_id IN (SELECT rental_inventory_members(NEW.asset_id))
        AND status = 'RESERVED' AND start_at < NEW.end_at AND end_at > NEW.start_at
    ) THEN
      RAISE EXCEPTION 'rental_inventory_capacity: shared commitment cannot be blocked' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
-- Alphabetical ordering acquires the pool lock before the existing capacity checks.
CREATE TRIGGER a_shared_inventory_capacity AFTER INSERT OR UPDATE ON asset_availabilities
  FOR EACH ROW EXECUTE FUNCTION check_shared_inventory_capacity();
CREATE TRIGGER a_shared_inventory_capacity AFTER INSERT OR UPDATE ON inventory_maintenance
  FOR EACH ROW EXECUTE FUNCTION check_shared_inventory_capacity();

CREATE FUNCTION guard_shared_inventory_link() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE pool inventory_pools%ROWTYPE;
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.inventory_pool_id IS NOT NULL AND NEW.inventory_pool_id IS DISTINCT FROM OLD.inventory_pool_id THEN
    RAISE EXCEPTION 'rental_inventory_capacity: shared inventory link is immutable' USING ERRCODE = '23514';
  END IF;
  IF NEW.inventory_pool_id IS NOT NULL THEN
    SELECT * INTO pool FROM inventory_pools WHERE id = NEW.inventory_pool_id FOR UPDATE;
    IF pool.id IS NULL OR pool.owner_id <> NEW.owner_id OR pool.total_quantity <> NEW.total_quantity THEN
      RAISE EXCEPTION 'rental_inventory_capacity: pool owner and stock must match listing' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER shared_inventory_link_guard BEFORE INSERT OR UPDATE OF inventory_pool_id, owner_id, total_quantity ON assets
  FOR EACH ROW EXECUTE FUNCTION guard_shared_inventory_link();

CREATE FUNCTION validate_shared_inventory_link() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.inventory_pool_id IS NOT NULL THEN
    IF rental_inventory_peak(NEW.id, CURRENT_TIMESTAMP::TIMESTAMP, '9999-01-01'::TIMESTAMP) > NEW.total_quantity
      OR EXISTS (
        SELECT 1 FROM asset_availabilities b JOIN asset_availabilities r
          ON r.asset_id IN (SELECT rental_inventory_members(NEW.id)) AND r.status = 'RESERVED'
          AND r.start_at < b.end_at AND r.end_at > b.start_at
        WHERE b.asset_id IN (SELECT rental_inventory_members(NEW.id)) AND b.status = 'BLOCKED'
          AND r.end_at > CURRENT_TIMESTAMP AND b.end_at > CURRENT_TIMESTAMP
      ) THEN
      RAISE EXCEPTION 'rental_inventory_capacity: linking invalidates shared commitments' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER shared_inventory_link_valid AFTER INSERT OR UPDATE OF inventory_pool_id ON assets
  FOR EACH ROW EXECUTE FUNCTION validate_shared_inventory_link();

CREATE FUNCTION guard_inventory_pool_update() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE member UUID;
BEGIN
  IF NEW.owner_id IS DISTINCT FROM OLD.owner_id OR NEW.physical_reference IS DISTINCT FROM OLD.physical_reference THEN
    RAISE EXCEPTION 'rental_inventory_capacity: physical inventory identity is immutable' USING ERRCODE = '23514';
  END IF;
  IF NEW.total_quantity < OLD.total_quantity THEN
    SELECT id INTO member FROM assets WHERE inventory_pool_id = NEW.id LIMIT 1;
    IF member IS NOT NULL AND (
      rental_inventory_peak(member, CURRENT_TIMESTAMP::TIMESTAMP, '9999-01-01'::TIMESTAMP) > NEW.total_quantity
      OR (NEW.total_quantity = 1 AND EXISTS (SELECT 1 FROM asset_availabilities
        WHERE asset_id IN (SELECT rental_inventory_members(member)) AND status = 'RESERVED'
          AND pooled_reservation AND end_at > CURRENT_TIMESTAMP))) THEN
      RAISE EXCEPTION 'rental_inventory_capacity: pool reduction invalidates commitments' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER inventory_pool_update_guard BEFORE UPDATE ON inventory_pools
  FOR EACH ROW EXECUTE FUNCTION guard_inventory_pool_update();
CREATE FUNCTION sync_inventory_pool_stock() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.total_quantity <> OLD.total_quantity THEN
    UPDATE assets SET total_quantity = NEW.total_quantity, updated_at = CURRENT_TIMESTAMP
      WHERE inventory_pool_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER inventory_pool_stock_sync AFTER UPDATE OF total_quantity ON inventory_pools
  FOR EACH ROW EXECUTE FUNCTION sync_inventory_pool_stock();
