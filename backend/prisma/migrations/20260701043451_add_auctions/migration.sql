-- CreateEnum
CREATE TYPE "AuctionType" AS ENUM ('FORWARD', 'REVERSE');

-- CreateEnum
CREATE TYPE "AuctionStatus" AS ENUM ('DRAFT', 'SCHEDULED', 'OPEN', 'CLOSED', 'CANCELLED');

-- CreateTable
CREATE TABLE "auctions" (
    "id" UUID NOT NULL,
    "creator_id" UUID NOT NULL,
    "asset_id" UUID NOT NULL,
    "availability_id" UUID NOT NULL,
    "title" VARCHAR(180) NOT NULL,
    "description" VARCHAR(1000),
    "auction_type" "AuctionType" NOT NULL,
    "status" "AuctionStatus" NOT NULL DEFAULT 'DRAFT',
    "start_at" TIMESTAMP(3) NOT NULL,
    "end_at" TIMESTAMP(3) NOT NULL,
    "starting_price" DECIMAL(14,2) NOT NULL,
    "reserve_price" DECIMAL(14,2),
    "bid_step_amount" DECIMAL(14,2),
    "currency" VARCHAR(3) NOT NULL DEFAULT 'IDR',
    "published_at" TIMESTAMP(3),
    "cancelled_at" TIMESTAMP(3),
    "closed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "auctions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "auctions_creator_id_idx" ON "auctions"("creator_id");

-- CreateIndex
CREATE INDEX "auctions_asset_id_idx" ON "auctions"("asset_id");

-- CreateIndex
CREATE INDEX "auctions_availability_id_idx" ON "auctions"("availability_id");

-- CreateIndex
CREATE INDEX "auctions_auction_type_idx" ON "auctions"("auction_type");

-- CreateIndex
CREATE INDEX "auctions_status_idx" ON "auctions"("status");

-- CreateIndex
CREATE INDEX "auctions_start_at_idx" ON "auctions"("start_at");

-- CreateIndex
CREATE INDEX "auctions_end_at_idx" ON "auctions"("end_at");

-- AddForeignKey
ALTER TABLE "auctions" ADD CONSTRAINT "auctions_creator_id_fkey" FOREIGN KEY ("creator_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "auctions" ADD CONSTRAINT "auctions_asset_id_fkey" FOREIGN KEY ("asset_id") REFERENCES "assets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "auctions" ADD CONSTRAINT "auctions_availability_id_fkey" FOREIGN KEY ("availability_id") REFERENCES "asset_availabilities"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
