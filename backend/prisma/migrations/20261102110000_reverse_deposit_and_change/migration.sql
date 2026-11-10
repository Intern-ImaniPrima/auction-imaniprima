-- Reverse orders get the same simulated deposit and both-parties schedule change as direct rentals
-- (user decisions, 21 October 2026). The deposit is frozen from the Seller's offer at award time.
ALTER TABLE "orders"
  ADD COLUMN "deposit_amount" DECIMAL(14,2) NOT NULL DEFAULT 0,
  ADD COLUMN "deposit_refunded_at" TIMESTAMP(3),
  ADD CONSTRAINT "orders_deposit_amount_nonnegative" CHECK ("deposit_amount" >= 0);

CREATE TABLE "order_change_requests" (
  "id" UUID NOT NULL,
  "order_id" UUID NOT NULL,
  "proposed_by_id" UUID NOT NULL,
  "responded_by_id" UUID,
  "status" "RentalChangeStatus" NOT NULL DEFAULT 'PENDING',
  "previous_start_at" TIMESTAMP(3) NOT NULL,
  "previous_end_at" TIMESTAMP(3) NOT NULL,
  "previous_amount" DECIMAL(14,2) NOT NULL,
  "proposed_start_at" TIMESTAMP(3) NOT NULL,
  "proposed_end_at" TIMESTAMP(3) NOT NULL,
  "proposed_amount" DECIMAL(14,2) NOT NULL,
  "note" VARCHAR(500),
  "response_note" VARCHAR(500),
  "responded_at" TIMESTAMP(3),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "order_change_requests_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "order_change_requests_interval" CHECK ("proposed_end_at" > "proposed_start_at"),
  CONSTRAINT "order_change_requests_amounts" CHECK ("proposed_amount" > 0 AND "previous_amount" > 0)
);

CREATE INDEX "order_change_requests_order_id_status_idx" ON "order_change_requests"("order_id", "status");
-- At most one open proposal per order.
CREATE UNIQUE INDEX "order_change_requests_one_pending" ON "order_change_requests"("order_id") WHERE "status" = 'PENDING';

ALTER TABLE "order_change_requests" ADD CONSTRAINT "order_change_requests_order_id_fkey"
  FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "order_change_requests" ADD CONSTRAINT "order_change_requests_proposed_by_id_fkey"
  FOREIGN KEY ("proposed_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "order_change_requests" ADD CONSTRAINT "order_change_requests_responded_by_id_fkey"
  FOREIGN KEY ("responded_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- The schedule and agreed package price stay immutable except for one transition: a change the
-- other party accepted, matching an ACCEPTED order_change_requests row exactly. A Reverse order is
-- one package, so its unit price always equals the package amount. The deposit never changes.
CREATE OR REPLACE FUNCTION "prevent_auction_order_booking_snapshot_mutation"()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF
    NEW."duration_unit" IS DISTINCT FROM OLD."duration_unit"
    OR NEW."billable_units" IS DISTINCT FROM OLD."billable_units"
    OR NEW."currency" IS DISTINCT FROM OLD."currency"
    OR NEW."deposit_amount" IS DISTINCT FROM OLD."deposit_amount"
  THEN
    RAISE EXCEPTION 'auction order schedule and pricing snapshot is immutable once created'
      USING ERRCODE = 'check_violation';
  END IF;

  IF
    (
      NEW."booking_start_at" IS DISTINCT FROM OLD."booking_start_at"
      OR NEW."booking_end_at" IS DISTINCT FROM OLD."booking_end_at"
      OR NEW."unit_price_amount" IS DISTINCT FROM OLD."unit_price_amount"
      OR NEW."amount" IS DISTINCT FROM OLD."amount"
    )
    AND (
      NEW."unit_price_amount" IS DISTINCT FROM NEW."amount"
      OR NOT EXISTS (
        SELECT 1 FROM "order_change_requests" AS change
        WHERE change."order_id" = NEW."id"
          AND change."status" = 'ACCEPTED'
          AND change."previous_start_at" = OLD."booking_start_at"
          AND change."previous_end_at" = OLD."booking_end_at"
          AND change."previous_amount" = OLD."amount"
          AND change."proposed_start_at" = NEW."booking_start_at"
          AND change."proposed_end_at" = NEW."booking_end_at"
          AND change."proposed_amount" = NEW."amount"
      )
    )
  THEN
    RAISE EXCEPTION 'auction order schedule and pricing snapshot is immutable once created'
      USING ERRCODE = 'check_violation';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER "orders_immutable_booking_snapshot" ON "orders";
CREATE TRIGGER "orders_immutable_booking_snapshot"
BEFORE UPDATE OF
  "booking_start_at",
  "booking_end_at",
  "unit_price_amount",
  "duration_unit",
  "billable_units",
  "amount",
  "currency",
  "deposit_amount"
ON "orders"
FOR EACH ROW
EXECUTE FUNCTION "prevent_auction_order_booking_snapshot_mutation"();
