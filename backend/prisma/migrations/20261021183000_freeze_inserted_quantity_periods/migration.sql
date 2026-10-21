CREATE OR REPLACE FUNCTION guard_reserved_quantity_periods() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (OLD.quantity_periods IS NOT NULL OR NEW.quantity_periods IS NOT NULL) AND (
    NEW.quantity_periods IS DISTINCT FROM OLD.quantity_periods OR NEW.quantity <> OLD.quantity
    OR (TG_TABLE_NAME = 'asset_availabilities' AND (to_jsonb(NEW)->>'start_at' <> to_jsonb(OLD)->>'start_at'
      OR to_jsonb(NEW)->>'end_at' <> to_jsonb(OLD)->>'end_at'))
    OR (TG_TABLE_NAME = 'bids' AND (to_jsonb(NEW)->>'offered_start_at' IS DISTINCT FROM to_jsonb(OLD)->>'offered_start_at'
      OR to_jsonb(NEW)->>'offered_end_at' IS DISTINCT FROM to_jsonb(OLD)->>'offered_end_at'))
  ) THEN RAISE EXCEPTION 'rental_inventory_capacity: quantity periods are immutable' USING ERRCODE = '23514'; END IF;
  RETURN NEW;
END;
$$;
