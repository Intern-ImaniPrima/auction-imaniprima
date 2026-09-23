ALTER TABLE "rental_orders"
  ADD COLUMN "booking_start_at" TIMESTAMP(3),
  ADD COLUMN "booking_end_at" TIMESTAMP(3),
  ADD COLUMN "unit_price_amount" DECIMAL(14, 2),
  ADD COLUMN "duration_unit" VARCHAR(40),
  ADD COLUMN "billable_units" INTEGER;

UPDATE "rental_orders" AS rental_order
SET
  "booking_start_at" = availability."start_at",
  "booking_end_at" = availability."end_at",
  "unit_price_amount" = rental_order."price_amount",
  "duration_unit" = 'booking',
  "billable_units" = 1
FROM "asset_availabilities" AS availability
WHERE availability."id" = rental_order."availability_id";

ALTER TABLE "rental_orders"
  ALTER COLUMN "booking_start_at" SET NOT NULL,
  ALTER COLUMN "booking_end_at" SET NOT NULL,
  ALTER COLUMN "unit_price_amount" SET NOT NULL,
  ALTER COLUMN "duration_unit" SET NOT NULL,
  ALTER COLUMN "billable_units" SET NOT NULL,
  ADD CONSTRAINT "rental_orders_valid_booking_schedule"
    CHECK ("booking_start_at" < "booking_end_at"),
  ADD CONSTRAINT "rental_orders_positive_unit_price"
    CHECK ("unit_price_amount" > 0),
  ADD CONSTRAINT "rental_orders_positive_billable_units"
    CHECK ("billable_units" > 0),
  ADD CONSTRAINT "rental_orders_supported_duration_unit"
    CHECK ("duration_unit" IN ('hour', 'day', 'night', 'week', 'booking')),
  ADD CONSTRAINT "rental_orders_valid_price_calculation"
    CHECK ("price_amount" = "unit_price_amount" * "billable_units");

CREATE INDEX "rental_orders_asset_id_booking_start_at_booking_end_at_idx"
  ON "rental_orders"("asset_id", "booking_start_at", "booking_end_at");

ALTER TABLE "orders"
  ADD COLUMN "booking_start_at" TIMESTAMP(3),
  ADD COLUMN "booking_end_at" TIMESTAMP(3),
  ADD COLUMN "unit_price_amount" DECIMAL(14, 2),
  ADD COLUMN "duration_unit" VARCHAR(40),
  ADD COLUMN "billable_units" INTEGER;

UPDATE "orders" AS marketplace_order
SET
  "booking_start_at" = COALESCE(
    service_request."start_at",
    availability."start_at",
    auction."start_at"
  ),
  "booking_end_at" = COALESCE(
    service_request."end_at",
    availability."end_at",
    auction."end_at"
  ),
  "unit_price_amount" = marketplace_order."amount",
  "duration_unit" = 'auction',
  "billable_units" = 1
FROM "auctions" AS auction
LEFT JOIN "service_requests" AS service_request
  ON service_request."id" = auction."service_request_id"
LEFT JOIN "asset_availabilities" AS availability
  ON availability."id" = auction."availability_id"
WHERE auction."id" = marketplace_order."auction_id";

ALTER TABLE "orders"
  ALTER COLUMN "booking_start_at" SET NOT NULL,
  ALTER COLUMN "booking_end_at" SET NOT NULL,
  ALTER COLUMN "unit_price_amount" SET NOT NULL,
  ALTER COLUMN "duration_unit" SET NOT NULL,
  ALTER COLUMN "billable_units" SET NOT NULL,
  ADD CONSTRAINT "orders_valid_booking_schedule"
    CHECK ("booking_start_at" < "booking_end_at"),
  ADD CONSTRAINT "orders_positive_unit_price"
    CHECK ("unit_price_amount" > 0),
  ADD CONSTRAINT "orders_positive_billable_units"
    CHECK ("billable_units" > 0),
  ADD CONSTRAINT "orders_supported_duration_unit"
    CHECK ("duration_unit" = 'auction'),
  ADD CONSTRAINT "orders_valid_price_calculation"
    CHECK ("amount" = "unit_price_amount" * "billable_units");

CREATE INDEX "orders_asset_id_booking_start_at_booking_end_at_idx"
  ON "orders"("asset_id", "booking_start_at", "booking_end_at");

CREATE FUNCTION "prevent_rental_booking_snapshot_mutation"()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF
    NEW."booking_start_at" IS DISTINCT FROM OLD."booking_start_at"
    OR NEW."booking_end_at" IS DISTINCT FROM OLD."booking_end_at"
    OR NEW."unit_price_amount" IS DISTINCT FROM OLD."unit_price_amount"
    OR NEW."duration_unit" IS DISTINCT FROM OLD."duration_unit"
    OR NEW."billable_units" IS DISTINCT FROM OLD."billable_units"
    OR NEW."price_amount" IS DISTINCT FROM OLD."price_amount"
    OR NEW."currency" IS DISTINCT FROM OLD."currency"
  THEN
    RAISE EXCEPTION 'rental booking schedule and pricing snapshot is immutable once created'
      USING ERRCODE = 'check_violation';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER "rental_orders_immutable_booking_snapshot"
BEFORE UPDATE OF
  "booking_start_at",
  "booking_end_at",
  "unit_price_amount",
  "duration_unit",
  "billable_units",
  "price_amount",
  "currency"
ON "rental_orders"
FOR EACH ROW
EXECUTE FUNCTION "prevent_rental_booking_snapshot_mutation"();

CREATE FUNCTION "prevent_auction_order_booking_snapshot_mutation"()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF
    NEW."booking_start_at" IS DISTINCT FROM OLD."booking_start_at"
    OR NEW."booking_end_at" IS DISTINCT FROM OLD."booking_end_at"
    OR NEW."unit_price_amount" IS DISTINCT FROM OLD."unit_price_amount"
    OR NEW."duration_unit" IS DISTINCT FROM OLD."duration_unit"
    OR NEW."billable_units" IS DISTINCT FROM OLD."billable_units"
    OR NEW."amount" IS DISTINCT FROM OLD."amount"
    OR NEW."currency" IS DISTINCT FROM OLD."currency"
  THEN
    RAISE EXCEPTION 'auction order schedule and pricing snapshot is immutable once created'
      USING ERRCODE = 'check_violation';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER "orders_immutable_booking_snapshot"
BEFORE UPDATE OF
  "booking_start_at",
  "booking_end_at",
  "unit_price_amount",
  "duration_unit",
  "billable_units",
  "amount",
  "currency"
ON "orders"
FOR EACH ROW
EXECUTE FUNCTION "prevent_auction_order_booking_snapshot_mutation"();
