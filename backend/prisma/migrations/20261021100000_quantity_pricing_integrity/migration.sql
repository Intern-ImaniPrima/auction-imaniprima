ALTER TABLE rental_orders DROP CONSTRAINT rental_orders_valid_price_calculation;
ALTER TABLE rental_orders ADD CONSTRAINT rental_orders_valid_price_calculation
  CHECK (price_amount = unit_price_amount * billable_units * quantity);

-- Reverse amount remains a fixed full offer; do not multiply it by quantity.
CREATE FUNCTION prevent_booking_quantity_mutation() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.quantity IS DISTINCT FROM OLD.quantity THEN
    RAISE EXCEPTION 'booking quantity snapshot is immutable once created' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER rental_quantity_immutable BEFORE UPDATE OF quantity ON rental_orders
  FOR EACH ROW EXECUTE FUNCTION prevent_booking_quantity_mutation();
CREATE TRIGGER order_quantity_immutable BEFORE UPDATE OF quantity ON orders
  FOR EACH ROW EXECUTE FUNCTION prevent_booking_quantity_mutation();
CREATE TRIGGER bid_quantity_immutable BEFORE UPDATE OF quantity ON bids
  FOR EACH ROW EXECUTE FUNCTION prevent_booking_quantity_mutation();
