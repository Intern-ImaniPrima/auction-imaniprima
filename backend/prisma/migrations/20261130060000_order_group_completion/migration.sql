BEGIN;

ALTER TABLE "order_groups" DROP CONSTRAINT "order_groups_status_valid";
ALTER TABLE "order_groups" ADD CONSTRAINT "order_groups_status_valid"
  CHECK ("status" IN ('PENDING_PAYMENT', 'CONFIRMED', 'CANCELLED', 'COMPLETED'));

-- A group completes only after every share; original prices, receipts and child history stay intact.
UPDATE "order_groups" AS groups
SET "status" = 'COMPLETED', "updated_at" = CURRENT_TIMESTAMP
WHERE groups."status" = 'CONFIRMED'
  AND EXISTS (SELECT 1 FROM "orders" WHERE "order_group_id" = groups."id")
  AND NOT EXISTS (
    SELECT 1 FROM "orders" WHERE "order_group_id" = groups."id" AND "status" <> 'COMPLETED'
  );

COMMIT;
