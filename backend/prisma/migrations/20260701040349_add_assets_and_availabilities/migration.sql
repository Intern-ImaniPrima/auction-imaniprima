-- CreateEnum
CREATE TYPE "AssetType" AS ENUM ('DOCUMENT_HANDLING', 'COURIER_SERVICE', 'VEHICLE', 'WAREHOUSE', 'MANPOWER', 'OTHER');

-- CreateEnum
CREATE TYPE "AssetStatus" AS ENUM ('DRAFT', 'ACTIVE', 'INACTIVE', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "AvailabilityStatus" AS ENUM ('AVAILABLE', 'RESERVED', 'BLOCKED', 'CANCELLED');

-- CreateTable
CREATE TABLE "assets" (
    "id" UUID NOT NULL,
    "owner_id" UUID NOT NULL,
    "name" VARCHAR(160) NOT NULL,
    "description" VARCHAR(1000),
    "asset_type" "AssetType" NOT NULL,
    "status" "AssetStatus" NOT NULL DEFAULT 'DRAFT',
    "base_location" VARCHAR(180) NOT NULL,
    "service_area" VARCHAR(300),
    "capacity_value" DECIMAL(12,2),
    "capacity_unit" VARCHAR(30),
    "metadata" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "assets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "asset_availabilities" (
    "id" UUID NOT NULL,
    "asset_id" UUID NOT NULL,
    "status" "AvailabilityStatus" NOT NULL DEFAULT 'AVAILABLE',
    "start_at" TIMESTAMP(3) NOT NULL,
    "end_at" TIMESTAMP(3) NOT NULL,
    "price_amount" DECIMAL(14,2),
    "currency" VARCHAR(3) NOT NULL DEFAULT 'IDR',
    "notes" VARCHAR(1000),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "asset_availabilities_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "assets_owner_id_idx" ON "assets"("owner_id");

-- CreateIndex
CREATE INDEX "assets_asset_type_idx" ON "assets"("asset_type");

-- CreateIndex
CREATE INDEX "assets_status_idx" ON "assets"("status");

-- CreateIndex
CREATE INDEX "asset_availabilities_asset_id_idx" ON "asset_availabilities"("asset_id");

-- CreateIndex
CREATE INDEX "asset_availabilities_status_idx" ON "asset_availabilities"("status");

-- CreateIndex
CREATE INDEX "asset_availabilities_start_at_idx" ON "asset_availabilities"("start_at");

-- CreateIndex
CREATE INDEX "asset_availabilities_end_at_idx" ON "asset_availabilities"("end_at");

-- CreateIndex
CREATE INDEX "asset_availabilities_asset_id_start_at_end_at_idx" ON "asset_availabilities"("asset_id", "start_at", "end_at");

-- AddForeignKey
ALTER TABLE "assets" ADD CONSTRAINT "assets_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "asset_availabilities" ADD CONSTRAINT "asset_availabilities_asset_id_fkey" FOREIGN KEY ("asset_id") REFERENCES "assets"("id") ON DELETE CASCADE ON UPDATE CASCADE;
