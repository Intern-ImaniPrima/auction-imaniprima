CREATE TYPE "OrderType" AS ENUM ('FORWARD_AUCTION', 'REVERSE_AUCTION');

CREATE TYPE "OrderStatus" AS ENUM ('PENDING_PAYMENT', 'CONFIRMED', 'CANCELLED', 'COMPLETED');

CREATE TABLE "orders" (
  "id" UUID NOT NULL,
  "order_type" "OrderType" NOT NULL,
  "auction_id" UUID NOT NULL,
  "winning_bid_id" UUID NOT NULL,
  "buyer_id" UUID NOT NULL,
  "vendor_id" UUID NOT NULL,
  "asset_id" UUID,
  "availability_id" UUID,
  "service_request_id" UUID,
  "amount" DECIMAL(14, 2) NOT NULL,
  "currency" VARCHAR(3) NOT NULL DEFAULT 'IDR',
  "status" "OrderStatus" NOT NULL DEFAULT 'PENDING_PAYMENT',
  "notes" VARCHAR(1000),
  "confirmed_at" TIMESTAMP(3),
  "cancelled_at" TIMESTAMP(3),
  "completed_at" TIMESTAMP(3),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "orders_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "orders_auction_id_key" ON "orders"("auction_id");
CREATE UNIQUE INDEX "orders_winning_bid_id_key" ON "orders"("winning_bid_id");
CREATE INDEX "orders_order_type_idx" ON "orders"("order_type");
CREATE INDEX "orders_buyer_id_idx" ON "orders"("buyer_id");
CREATE INDEX "orders_vendor_id_idx" ON "orders"("vendor_id");
CREATE INDEX "orders_asset_id_idx" ON "orders"("asset_id");
CREATE INDEX "orders_availability_id_idx" ON "orders"("availability_id");
CREATE INDEX "orders_service_request_id_idx" ON "orders"("service_request_id");
CREATE INDEX "orders_status_idx" ON "orders"("status");
CREATE INDEX "orders_created_at_idx" ON "orders"("created_at");

ALTER TABLE "orders"
  ADD CONSTRAINT "orders_auction_id_fkey"
  FOREIGN KEY ("auction_id")
  REFERENCES "auctions"("id")
  ON DELETE RESTRICT
  ON UPDATE CASCADE;

ALTER TABLE "orders"
  ADD CONSTRAINT "orders_winning_bid_id_fkey"
  FOREIGN KEY ("winning_bid_id")
  REFERENCES "bids"("id")
  ON DELETE RESTRICT
  ON UPDATE CASCADE;

ALTER TABLE "orders"
  ADD CONSTRAINT "orders_buyer_id_fkey"
  FOREIGN KEY ("buyer_id")
  REFERENCES "users"("id")
  ON DELETE RESTRICT
  ON UPDATE CASCADE;

ALTER TABLE "orders"
  ADD CONSTRAINT "orders_vendor_id_fkey"
  FOREIGN KEY ("vendor_id")
  REFERENCES "users"("id")
  ON DELETE RESTRICT
  ON UPDATE CASCADE;

ALTER TABLE "orders"
  ADD CONSTRAINT "orders_asset_id_fkey"
  FOREIGN KEY ("asset_id")
  REFERENCES "assets"("id")
  ON DELETE RESTRICT
  ON UPDATE CASCADE;

ALTER TABLE "orders"
  ADD CONSTRAINT "orders_availability_id_fkey"
  FOREIGN KEY ("availability_id")
  REFERENCES "asset_availabilities"("id")
  ON DELETE RESTRICT
  ON UPDATE CASCADE;

ALTER TABLE "orders"
  ADD CONSTRAINT "orders_service_request_id_fkey"
  FOREIGN KEY ("service_request_id")
  REFERENCES "service_requests"("id")
  ON DELETE RESTRICT
  ON UPDATE CASCADE;
