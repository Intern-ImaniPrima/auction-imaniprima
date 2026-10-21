ALTER TABLE service_requests ADD COLUMN quantity_periods JSONB;
ALTER TABLE bids ADD COLUMN quantity_periods JSONB;
ALTER TABLE asset_availabilities ADD COLUMN quantity_periods JSONB;

CREATE FUNCTION valid_quantity_periods(periods JSONB, begins TIMESTAMP, ends TIMESTAMP, peak INTEGER)
RETURNS BOOLEAN LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE item JSONB; cursor_at TIMESTAMP := begins; a TIMESTAMP; b TIMESTAMP; q INTEGER; highest INTEGER := 0;
BEGIN
  IF periods IS NULL THEN RETURN TRUE; END IF;
  IF jsonb_typeof(periods) <> 'array' OR jsonb_array_length(periods) NOT BETWEEN 1 AND 60 OR begins IS NULL OR ends IS NULL THEN RETURN FALSE; END IF;
  FOR item IN SELECT value FROM jsonb_array_elements(periods) LOOP
    IF jsonb_typeof(item) <> 'object' OR (SELECT count(*) FROM jsonb_object_keys(item)) <> 3
      OR NOT item ?& ARRAY['startAt','endAt','quantity']
      OR jsonb_typeof(item->'startAt') <> 'string' OR jsonb_typeof(item->'endAt') <> 'string'
      OR jsonb_typeof(item->'quantity') <> 'number'
      OR item->>'startAt' !~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$'
      OR item->>'endAt' !~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$' THEN RETURN FALSE; END IF;
    IF (item->>'quantity')::NUMERIC <> trunc((item->>'quantity')::NUMERIC) THEN RETURN FALSE; END IF;
    q := (item->>'quantity')::INTEGER;
    a := (item->>'startAt')::TIMESTAMPTZ AT TIME ZONE 'UTC';
    b := (item->>'endAt')::TIMESTAMPTZ AT TIME ZONE 'UTC';
    IF q NOT BETWEEN 1 AND 10000 OR a <> cursor_at OR b <= a THEN RETURN FALSE; END IF;
    highest := greatest(highest, q); cursor_at := b;
  END LOOP;
  RETURN cursor_at = ends AND highest = peak;
EXCEPTION WHEN OTHERS THEN RETURN FALSE;
END;
$$;

ALTER TABLE service_requests ADD CONSTRAINT service_request_quantity_periods_valid CHECK (
  valid_quantity_periods(quantity_periods, start_at, end_at, quantity) AND (quantity_periods IS NULL OR max_quantity IS NULL));
ALTER TABLE bids ADD CONSTRAINT bid_quantity_periods_valid CHECK (
  valid_quantity_periods(quantity_periods, offered_start_at, offered_end_at, quantity));
ALTER TABLE asset_availabilities ADD CONSTRAINT availability_quantity_periods_valid CHECK (
  valid_quantity_periods(quantity_periods, start_at, end_at, quantity) AND (quantity_periods IS NULL OR pooled_reservation));

CREATE FUNCTION guard_reserved_quantity_periods() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.quantity_periods IS NOT NULL AND (
    NEW.quantity_periods IS DISTINCT FROM OLD.quantity_periods OR NEW.quantity <> OLD.quantity
    OR (TG_TABLE_NAME = 'asset_availabilities' AND (to_jsonb(NEW)->>'start_at' <> to_jsonb(OLD)->>'start_at'
      OR to_jsonb(NEW)->>'end_at' <> to_jsonb(OLD)->>'end_at'))
    OR (TG_TABLE_NAME = 'bids' AND (to_jsonb(NEW)->>'offered_start_at' IS DISTINCT FROM to_jsonb(OLD)->>'offered_start_at'
      OR to_jsonb(NEW)->>'offered_end_at' IS DISTINCT FROM to_jsonb(OLD)->>'offered_end_at'))
  ) THEN RAISE EXCEPTION 'rental_inventory_capacity: quantity periods are immutable' USING ERRCODE = '23514'; END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER b_guard_reserved_quantity_periods BEFORE UPDATE ON asset_availabilities FOR EACH ROW EXECUTE FUNCTION guard_reserved_quantity_periods();
CREATE TRIGGER b_guard_bid_quantity_periods BEFORE UPDATE ON bids FOR EACH ROW EXECUTE FUNCTION guard_reserved_quantity_periods();

CREATE FUNCTION rental_period_runs(periods JSONB, begins TIMESTAMP, ends TIMESTAMP, units INTEGER, before_minutes INTEGER, after_minutes INTEGER)
RETURNS TABLE(start_at TIMESTAMP, end_at TIMESTAMP, quantity INTEGER) LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE level INTEGER; previous INTEGER := 0; item JSONB; run_start TIMESTAMP; run_end TIMESTAMP;
BEGIN
  IF periods IS NULL THEN
    RETURN QUERY SELECT begins - before_minutes * INTERVAL '1 minute', ends + after_minutes * INTERVAL '1 minute', units;
    RETURN;
  END IF;
  FOR level IN SELECT DISTINCT (value->>'quantity')::INTEGER FROM jsonb_array_elements(periods) ORDER BY 1 LOOP
    run_start := NULL;
    FOR item IN SELECT value FROM jsonb_array_elements(periods) LOOP
      IF (item->>'quantity')::INTEGER >= level THEN
        IF run_start IS NULL THEN run_start := (item->>'startAt')::TIMESTAMPTZ AT TIME ZONE 'UTC'; END IF;
        run_end := (item->>'endAt')::TIMESTAMPTZ AT TIME ZONE 'UTC';
      ELSIF run_start IS NOT NULL THEN
        RETURN QUERY SELECT run_start - before_minutes * INTERVAL '1 minute', run_end + after_minutes * INTERVAL '1 minute', level - previous;
        run_start := NULL;
      END IF;
    END LOOP;
    IF run_start IS NOT NULL THEN
      RETURN QUERY SELECT run_start - before_minutes * INTERVAL '1 minute', run_end + after_minutes * INTERVAL '1 minute', level - previous;
    END IF;
    previous := level;
  END LOOP;
END;
$$;

CREATE OR REPLACE FUNCTION rental_inventory_peak(asset UUID, begins TIMESTAMP, ends TIMESTAMP) RETURNS BIGINT
LANGUAGE sql AS $$
  WITH members AS (SELECT rental_inventory_members(asset) AS id), occupied AS (
    SELECT r.start_at, r.end_at, r.quantity FROM asset_availabilities v
      CROSS JOIN LATERAL rental_period_runs(v.quantity_periods, v.start_at, v.end_at, v.quantity, v.buffer_before_minutes, v.buffer_after_minutes) r
      WHERE v.asset_id IN (SELECT id FROM members) AND v.status = 'RESERVED' AND v.occupied_start_at < ends AND v.occupied_end_at > begins
    UNION ALL
    SELECT start_at, end_at, quantity FROM inventory_maintenance
      WHERE asset_id IN (SELECT id FROM members) AND status = 'ACTIVE' AND start_at < ends AND end_at > begins
  ), events AS (
    SELECT GREATEST(start_at, begins) AS at, quantity::BIGINT AS delta FROM occupied WHERE start_at < ends AND end_at > begins
    UNION ALL SELECT LEAST(end_at, ends), -quantity::BIGINT FROM occupied WHERE start_at < ends AND end_at > begins
  ), grouped AS (SELECT at, SUM(delta) AS delta FROM events GROUP BY at),
  usage AS (SELECT SUM(delta) OVER (ORDER BY at) AS used FROM grouped)
  SELECT COALESCE(MAX(used), 0)::BIGINT FROM usage
$$;
