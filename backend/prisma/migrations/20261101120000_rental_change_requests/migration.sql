-- Paid-rental schedule changes that both parties consent to (user decision, 21 October 2026).
ALTER TYPE "NotificationType" ADD VALUE 'RENTAL_CHANGE_PROPOSED';
ALTER TYPE "NotificationType" ADD VALUE 'RENTAL_CHANGE_ANSWERED';

CREATE TYPE "RentalChangeStatus" AS ENUM ('PENDING', 'ACCEPTED', 'REJECTED', 'WITHDRAWN');

CREATE TABLE "rental_change_requests" (
  "id" UUID NOT NULL,
  "rental_order_id" UUID NOT NULL,
  "proposed_by_id" UUID NOT NULL,
  "responded_by_id" UUID,
  "status" "RentalChangeStatus" NOT NULL DEFAULT 'PENDING',
  "previous_start_at" TIMESTAMP(3) NOT NULL,
  "previous_end_at" TIMESTAMP(3) NOT NULL,
  "previous_price_amount" DECIMAL(14,2) NOT NULL,
  "proposed_start_at" TIMESTAMP(3) NOT NULL,
  "proposed_end_at" TIMESTAMP(3) NOT NULL,
  "proposed_price_amount" DECIMAL(14,2) NOT NULL,
  "billable_units" INTEGER NOT NULL,
  "note" VARCHAR(500),
  "response_note" VARCHAR(500),
  "responded_at" TIMESTAMP(3),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "rental_change_requests_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "rental_change_requests_interval" CHECK ("proposed_end_at" > "proposed_start_at"),
  CONSTRAINT "rental_change_requests_amounts" CHECK ("proposed_price_amount" > 0 AND "previous_price_amount" >= 0),
  CONSTRAINT "rental_change_requests_billable_units" CHECK ("billable_units" > 0)
);

CREATE INDEX "rental_change_requests_rental_order_id_status_idx" ON "rental_change_requests"("rental_order_id", "status");
-- At most one open proposal per rental.
CREATE UNIQUE INDEX "rental_change_requests_one_pending" ON "rental_change_requests"("rental_order_id") WHERE "status" = 'PENDING';

ALTER TABLE "rental_change_requests" ADD CONSTRAINT "rental_change_requests_rental_order_id_fkey"
  FOREIGN KEY ("rental_order_id") REFERENCES "rental_orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "rental_change_requests" ADD CONSTRAINT "rental_change_requests_proposed_by_id_fkey"
  FOREIGN KEY ("proposed_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "rental_change_requests" ADD CONSTRAINT "rental_change_requests_responded_by_id_fkey"
  FOREIGN KEY ("responded_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
