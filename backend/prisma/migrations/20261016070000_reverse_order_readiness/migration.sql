ALTER TABLE "orders"
  ADD COLUMN "seller_acknowledged_at" TIMESTAMP(3),
  ADD COLUMN "seller_acknowledgement_note" VARCHAR(500);

ALTER TYPE "NotificationType" ADD VALUE 'ORDER_ACKNOWLEDGED';
