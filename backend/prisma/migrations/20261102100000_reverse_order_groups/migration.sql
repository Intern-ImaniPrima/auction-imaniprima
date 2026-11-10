-- C-12b: one atomic award, checkout, cancellation and expiry for a multi-Seller allocation.
ALTER TYPE "IdempotencyOperation" ADD VALUE 'ORDER_GROUP_PAYMENT';
ALTER TYPE "IdempotencyOperation" ADD VALUE 'ORDER_GROUP_MARK_AS_PAID';

CREATE TABLE "order_groups" (
    "id" UUID NOT NULL,
    "auction_id" UUID NOT NULL,
    "service_request_id" UUID NOT NULL,
    "buyer_id" UUID NOT NULL,
    "status" "OrderStatus" NOT NULL DEFAULT 'PENDING_PAYMENT',
    "total_amount" DECIMAL(14,2) NOT NULL,
    "currency" VARCHAR(3) NOT NULL DEFAULT 'IDR',
    "booking_start_at" TIMESTAMP(3) NOT NULL,
    "booking_end_at" TIMESTAMP(3) NOT NULL,
    "payment_expires_at" TIMESTAMP(3) NOT NULL,
    "confirmed_at" TIMESTAMP(3),
    "cancelled_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "order_groups_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "order_groups_total_positive" CHECK ("total_amount" > 0),
    CONSTRAINT "order_groups_schedule_valid" CHECK ("booking_end_at" > "booking_start_at"),
    -- Children complete one by one; the group itself only tracks the shared checkout.
    CONSTRAINT "order_groups_status_valid" CHECK ("status" IN ('PENDING_PAYMENT', 'CONFIRMED', 'CANCELLED'))
);

CREATE UNIQUE INDEX "order_groups_auction_id_key" ON "order_groups"("auction_id");
CREATE INDEX "order_groups_buyer_id_idx" ON "order_groups"("buyer_id");
CREATE INDEX "order_groups_service_request_id_idx" ON "order_groups"("service_request_id");
CREATE INDEX "order_groups_status_payment_expires_at_idx" ON "order_groups"("status", "payment_expires_at");

ALTER TABLE "order_groups"
  ADD CONSTRAINT "order_groups_auction_id_fkey"
  FOREIGN KEY ("auction_id") REFERENCES "auctions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "order_groups"
  ADD CONSTRAINT "order_groups_service_request_id_fkey"
  FOREIGN KEY ("service_request_id") REFERENCES "service_requests"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "order_groups"
  ADD CONSTRAINT "order_groups_buyer_id_fkey"
  FOREIGN KEY ("buyer_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "orders" ADD COLUMN "order_group_id" UUID;
ALTER TABLE "orders"
  ADD CONSTRAINT "orders_order_group_id_fkey"
  FOREIGN KEY ("order_group_id") REFERENCES "order_groups"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- A single-Seller award still has exactly one order per auction; group children share the auction.
DROP INDEX "orders_auction_id_key";
CREATE UNIQUE INDEX "orders_single_award_auction_key" ON "orders"("auction_id") WHERE "order_group_id" IS NULL;
CREATE INDEX "orders_auction_id_idx" ON "orders"("auction_id");
CREATE INDEX "orders_order_group_id_idx" ON "orders"("order_group_id");
