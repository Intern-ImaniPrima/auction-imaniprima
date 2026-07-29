ALTER TABLE "auctions" ADD COLUMN "service_request_id" UUID;

ALTER TABLE "auctions" ALTER COLUMN "asset_id" DROP NOT NULL;
ALTER TABLE "auctions" ALTER COLUMN "availability_id" DROP NOT NULL;

CREATE INDEX "auctions_service_request_id_idx" ON "auctions"("service_request_id");

ALTER TABLE "auctions"
  ADD CONSTRAINT "auctions_service_request_id_fkey"
  FOREIGN KEY ("service_request_id")
  REFERENCES "service_requests"("id")
  ON DELETE RESTRICT
  ON UPDATE CASCADE;
