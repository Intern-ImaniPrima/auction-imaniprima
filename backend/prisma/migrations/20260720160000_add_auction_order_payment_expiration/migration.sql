-- Auction orders use a persisted payment deadline so background expiration and
-- payment requests always evaluate the same value.
ALTER TABLE "orders"
ADD COLUMN "payment_expires_at" TIMESTAMP(3);

UPDATE "orders"
SET "payment_expires_at" = "created_at" + INTERVAL '30 minutes'
WHERE "status" = 'PENDING_PAYMENT';

CREATE INDEX "orders_status_payment_expires_at_idx"
ON "orders"("status", "payment_expires_at");
