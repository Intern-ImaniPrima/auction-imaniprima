-- A cancelled rental releases its availability so another buyer can book it.
-- Keep historical rental rows while relying on the availability status lock to
-- ensure that only one non-cancelled booking can reserve a slot at a time.
DROP INDEX "rental_orders_availability_id_key";

CREATE INDEX "rental_orders_availability_id_idx" ON "rental_orders"("availability_id");
