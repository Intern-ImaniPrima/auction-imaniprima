-- CreateEnum
CREATE TYPE "RentalOrderStatus" AS ENUM ('PENDING_PAYMENT', 'CONFIRMED', 'CANCELLED', 'COMPLETED');

-- CreateTable
CREATE TABLE "rental_orders" (
    "id" UUID NOT NULL,
    "buyer_id" UUID NOT NULL,
    "vendor_id" UUID NOT NULL,
    "asset_id" UUID NOT NULL,
    "availability_id" UUID NOT NULL,
    "price_amount" DECIMAL(14,2) NOT NULL,
    "currency" VARCHAR(3) NOT NULL DEFAULT 'IDR',
    "status" "RentalOrderStatus" NOT NULL DEFAULT 'PENDING_PAYMENT',
    "notes" VARCHAR(1000),
    "confirmed_at" TIMESTAMP(3),
    "cancelled_at" TIMESTAMP(3),
    "completed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "rental_orders_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "rental_orders_availability_id_key" ON "rental_orders"("availability_id");

-- CreateIndex
CREATE INDEX "rental_orders_buyer_id_idx" ON "rental_orders"("buyer_id");

-- CreateIndex
CREATE INDEX "rental_orders_vendor_id_idx" ON "rental_orders"("vendor_id");

-- CreateIndex
CREATE INDEX "rental_orders_asset_id_idx" ON "rental_orders"("asset_id");

-- CreateIndex
CREATE INDEX "rental_orders_status_idx" ON "rental_orders"("status");

-- CreateIndex
CREATE INDEX "rental_orders_created_at_idx" ON "rental_orders"("created_at");

-- AddForeignKey
ALTER TABLE "rental_orders" ADD CONSTRAINT "rental_orders_buyer_id_fkey" FOREIGN KEY ("buyer_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_orders" ADD CONSTRAINT "rental_orders_vendor_id_fkey" FOREIGN KEY ("vendor_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_orders" ADD CONSTRAINT "rental_orders_asset_id_fkey" FOREIGN KEY ("asset_id") REFERENCES "assets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_orders" ADD CONSTRAINT "rental_orders_availability_id_fkey" FOREIGN KEY ("availability_id") REFERENCES "asset_availabilities"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
