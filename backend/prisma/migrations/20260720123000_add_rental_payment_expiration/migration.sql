-- Persist the payment deadline so clients and background workers use the same
-- value even when runtime configuration changes later.
ALTER TABLE "rental_orders"
ADD COLUMN "payment_expires_at" TIMESTAMP(3);

-- Existing pending rentals receive the default 30-minute deadline. Historical
-- non-pending rows remain nullable because they no longer require payment.
UPDATE "rental_orders"
SET "payment_expires_at" = "created_at" + INTERVAL '30 minutes'
WHERE "status" = 'PENDING_PAYMENT';

CREATE INDEX "rental_orders_status_payment_expires_at_idx"
ON "rental_orders"("status", "payment_expires_at");
