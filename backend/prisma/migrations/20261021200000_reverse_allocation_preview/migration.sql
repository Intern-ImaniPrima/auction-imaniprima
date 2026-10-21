CREATE TYPE "ReverseFulfillmentMode" AS ENUM ('SINGLE_SELLER', 'MULTI_SELLER');
CREATE TYPE "BidPriceBasis" AS ENUM ('FIXED_PACKAGE', 'PER_UNIT');
ALTER TABLE service_requests ADD COLUMN fulfillment_mode "ReverseFulfillmentMode" NOT NULL DEFAULT 'SINGLE_SELLER';
ALTER TABLE bids ADD COLUMN price_basis "BidPriceBasis" NOT NULL DEFAULT 'FIXED_PACKAGE',
  ADD COLUMN unit_offer_amount DECIMAL(14,2);
ALTER TABLE bids ADD CONSTRAINT bid_price_basis_valid CHECK (
  (price_basis = 'FIXED_PACKAGE' AND unit_offer_amount IS NULL)
  OR (price_basis = 'PER_UNIT' AND unit_offer_amount > 0 AND unit_offer_amount IS NOT NULL
    AND amount = unit_offer_amount * quantity AND quantity_periods IS NULL));

CREATE FUNCTION guard_unit_bid_quote() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND (OLD.price_basis = 'PER_UNIT' OR NEW.price_basis = 'PER_UNIT') AND (
    OLD.price_basis <> NEW.price_basis OR OLD.unit_offer_amount IS DISTINCT FROM NEW.unit_offer_amount
    OR OLD.amount <> NEW.amount OR OLD.quantity <> NEW.quantity
    OR OLD.auction_id <> NEW.auction_id OR OLD.asset_id IS DISTINCT FROM NEW.asset_id
    OR OLD.offered_start_at IS DISTINCT FROM NEW.offered_start_at
    OR OLD.offered_end_at IS DISTINCT FROM NEW.offered_end_at
  ) THEN RAISE EXCEPTION 'rental_inventory_capacity: unit bid quote is immutable' USING ERRCODE = '23514'; END IF;
  IF NEW.price_basis = 'PER_UNIT' AND NOT EXISTS (
    SELECT 1 FROM auctions a JOIN service_requests r ON r.id = a.service_request_id
    WHERE a.id = NEW.auction_id AND a.auction_type = 'REVERSE' AND r.fulfillment_mode = 'MULTI_SELLER'
      AND r.quantity_periods IS NULL
  ) THEN RAISE EXCEPTION 'rental_inventory_capacity: unit quote requires flat multi seller request' USING ERRCODE = '23514'; END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER c_guard_unit_bid_quote BEFORE INSERT OR UPDATE ON bids FOR EACH ROW EXECUTE FUNCTION guard_unit_bid_quote();
