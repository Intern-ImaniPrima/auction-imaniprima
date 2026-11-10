-- The booking schedule and price stay immutable, except for one transition: a schedule change
-- the other party accepted. The update must match an ACCEPTED rental_change_requests row for this
-- rental exactly (previous -> proposed). Unit rate, duration unit and currency never change.
CREATE OR REPLACE FUNCTION "prevent_rental_booking_snapshot_mutation"()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF
    NEW."unit_price_amount" IS DISTINCT FROM OLD."unit_price_amount"
    OR NEW."duration_unit" IS DISTINCT FROM OLD."duration_unit"
    OR NEW."currency" IS DISTINCT FROM OLD."currency"
  THEN
    RAISE EXCEPTION 'rental booking schedule and pricing snapshot is immutable once created'
      USING ERRCODE = 'check_violation';
  END IF;

  IF
    (
      NEW."booking_start_at" IS DISTINCT FROM OLD."booking_start_at"
      OR NEW."booking_end_at" IS DISTINCT FROM OLD."booking_end_at"
      OR NEW."billable_units" IS DISTINCT FROM OLD."billable_units"
      OR NEW."price_amount" IS DISTINCT FROM OLD."price_amount"
    )
    AND NOT EXISTS (
      SELECT 1 FROM "rental_change_requests" AS change
      WHERE change."rental_order_id" = NEW."id"
        AND change."status" = 'ACCEPTED'
        AND change."previous_start_at" = OLD."booking_start_at"
        AND change."previous_end_at" = OLD."booking_end_at"
        AND change."previous_price_amount" = OLD."price_amount"
        AND change."proposed_start_at" = NEW."booking_start_at"
        AND change."proposed_end_at" = NEW."booking_end_at"
        AND change."proposed_price_amount" = NEW."price_amount"
        AND change."billable_units" = NEW."billable_units"
    )
  THEN
    RAISE EXCEPTION 'rental booking schedule and pricing snapshot is immutable once created'
      USING ERRCODE = 'check_violation';
  END IF;

  RETURN NEW;
END;
$$;
