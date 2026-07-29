-- CreateEnum
CREATE TYPE "ServiceRequestStatus" AS ENUM ('DRAFT', 'OPEN', 'ON_AUCTION', 'CLOSED', 'CANCELLED');

-- CreateTable
CREATE TABLE "service_requests" (
    "id" UUID NOT NULL,
    "buyer_id" UUID NOT NULL,
    "request_type" "AssetType" NOT NULL,
    "title" VARCHAR(180) NOT NULL,
    "description" VARCHAR(1000),
    "origin_location" VARCHAR(180),
    "destination_location" VARCHAR(180),
    "start_at" TIMESTAMP(3) NOT NULL,
    "end_at" TIMESTAMP(3) NOT NULL,
    "max_budget" DECIMAL(14,2),
    "currency" VARCHAR(3) NOT NULL DEFAULT 'IDR',
    "status" "ServiceRequestStatus" NOT NULL DEFAULT 'DRAFT',
    "metadata" JSONB,
    "opened_at" TIMESTAMP(3),
    "cancelled_at" TIMESTAMP(3),
    "closed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "service_requests_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "service_requests_buyer_id_idx" ON "service_requests"("buyer_id");

-- CreateIndex
CREATE INDEX "service_requests_request_type_idx" ON "service_requests"("request_type");

-- CreateIndex
CREATE INDEX "service_requests_status_idx" ON "service_requests"("status");

-- CreateIndex
CREATE INDEX "service_requests_start_at_idx" ON "service_requests"("start_at");

-- CreateIndex
CREATE INDEX "service_requests_end_at_idx" ON "service_requests"("end_at");

-- AddForeignKey
ALTER TABLE "service_requests" ADD CONSTRAINT "service_requests_buyer_id_fkey" FOREIGN KEY ("buyer_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
