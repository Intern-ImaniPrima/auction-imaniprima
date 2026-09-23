CREATE TABLE "asset_media" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "asset_id" UUID NOT NULL,
    "storage_url" VARCHAR(500) NOT NULL,
    "original_name" VARCHAR(255) NOT NULL,
    "mime_type" VARCHAR(100) NOT NULL,
    "size_bytes" INTEGER NOT NULL,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "asset_media_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "asset_media_size_bytes_check" CHECK ("size_bytes" > 0),
    CONSTRAINT "asset_media_sort_order_check" CHECK ("sort_order" >= 0)
);

CREATE UNIQUE INDEX "asset_media_storage_url_key" ON "asset_media"("storage_url");
CREATE UNIQUE INDEX "asset_media_asset_id_sort_order_key" ON "asset_media"("asset_id", "sort_order");
CREATE INDEX "asset_media_asset_id_created_at_idx" ON "asset_media"("asset_id", "created_at");

ALTER TABLE "asset_media"
ADD CONSTRAINT "asset_media_asset_id_fkey"
FOREIGN KEY ("asset_id") REFERENCES "assets"("id") ON DELETE CASCADE ON UPDATE CASCADE;
