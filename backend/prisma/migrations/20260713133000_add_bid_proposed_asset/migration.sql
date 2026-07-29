ALTER TABLE "bids" ADD COLUMN "asset_id" UUID;

CREATE INDEX "bids_asset_id_idx" ON "bids"("asset_id");

ALTER TABLE "bids" ADD CONSTRAINT "bids_asset_id_fkey" FOREIGN KEY ("asset_id") REFERENCES "assets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
