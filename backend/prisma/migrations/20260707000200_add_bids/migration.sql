CREATE TYPE "BidStatus" AS ENUM ('ACTIVE', 'WITHDRAWN', 'WINNING', 'REJECTED');

CREATE TABLE "bids" (
  "id" UUID NOT NULL,
  "auction_id" UUID NOT NULL,
  "bidder_id" UUID NOT NULL,
  "amount" DECIMAL(14, 2) NOT NULL,
  "currency" VARCHAR(3) NOT NULL DEFAULT 'IDR',
  "status" "BidStatus" NOT NULL DEFAULT 'ACTIVE',
  "notes" VARCHAR(1000),
  "submitted_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "withdrawn_at" TIMESTAMP(3),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "bids_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "bids_auction_id_idx" ON "bids"("auction_id");
CREATE INDEX "bids_bidder_id_idx" ON "bids"("bidder_id");
CREATE INDEX "bids_status_idx" ON "bids"("status");
CREATE INDEX "bids_amount_idx" ON "bids"("amount");
CREATE INDEX "bids_submitted_at_idx" ON "bids"("submitted_at");

ALTER TABLE "bids"
  ADD CONSTRAINT "bids_auction_id_fkey"
  FOREIGN KEY ("auction_id")
  REFERENCES "auctions"("id")
  ON DELETE RESTRICT
  ON UPDATE CASCADE;

ALTER TABLE "bids"
  ADD CONSTRAINT "bids_bidder_id_fkey"
  FOREIGN KEY ("bidder_id")
  REFERENCES "users"("id")
  ON DELETE RESTRICT
  ON UPDATE CASCADE;
