CREATE FUNCTION tracking_demo_route_valid(points jsonb) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE STRICT AS $$
DECLARE point jsonb;
BEGIN
  IF jsonb_typeof(points) <> 'array' THEN RETURN false; END IF;
  IF jsonb_array_length(points) NOT BETWEEN 2 AND 100 THEN RETURN false; END IF;
  FOR point IN SELECT value FROM jsonb_array_elements(points) LOOP
    IF jsonb_typeof(point) <> 'array' THEN RETURN false; END IF;
    IF jsonb_array_length(point) <> 2 THEN RETURN false; END IF;
    IF jsonb_typeof(point->0) <> 'number' OR jsonb_typeof(point->1) <> 'number' THEN RETURN false; END IF;
    IF (point->>0)::numeric NOT BETWEEN -180 AND 180 OR (point->>1)::numeric NOT BETWEEN -90 AND 90 THEN RETURN false; END IF;
  END LOOP;
  RETURN true;
END $$;

CREATE TABLE tracking_units (
  id uuid PRIMARY KEY,
  asset_id uuid NOT NULL REFERENCES assets(id) ON DELETE RESTRICT,
  label varchar(120) NOT NULL,
  source varchar(20) NOT NULL DEFAULT 'SIMULATED' CHECK (source = 'SIMULATED'),
  route_coordinates jsonb NOT NULL CHECK (tracking_demo_route_valid(route_coordinates)),
  duration_seconds integer NOT NULL CHECK (duration_seconds BETWEEN 60 AND 86400),
  started_at timestamp(3) NOT NULL,
  paused_at timestamp(3),
  catalog_visible boolean NOT NULL DEFAULT false,
  retired_at timestamp(3),
  order_id uuid REFERENCES orders(id) ON DELETE RESTRICT,
  rental_order_id uuid REFERENCES rental_orders(id) ON DELETE RESTRICT,
  created_at timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at timestamp(3) NOT NULL,
  CONSTRAINT tracking_single_target CHECK (order_id IS NULL OR rental_order_id IS NULL),
  CONSTRAINT tracking_pause_after_start CHECK (paused_at IS NULL OR paused_at >= started_at)
);
CREATE UNIQUE INDEX tracking_active_label_key ON tracking_units(asset_id, label) WHERE retired_at IS NULL;
CREATE INDEX tracking_units_asset_id_idx ON tracking_units(asset_id);
CREATE INDEX tracking_units_order_id_idx ON tracking_units(order_id);
CREATE INDEX tracking_units_rental_order_id_idx ON tracking_units(rental_order_id);
CREATE INDEX tracking_units_catalog_visible_retired_at_idx ON tracking_units(catalog_visible, retired_at);
