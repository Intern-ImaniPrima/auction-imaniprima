ALTER TYPE "NotificationType" ADD VALUE 'RENTAL_ACKNOWLEDGED';
ALTER TABLE "rental_orders"
  ADD COLUMN "seller_acknowledged_at" TIMESTAMP(3),
  ADD COLUMN "seller_acknowledgement_note" VARCHAR(500);
