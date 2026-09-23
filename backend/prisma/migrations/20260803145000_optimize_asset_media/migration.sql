ALTER TABLE "asset_media"
ADD COLUMN "thumbnail_storage_url" VARCHAR(500),
ADD COLUMN "source_mime_type" VARCHAR(100),
ADD COLUMN "source_size_bytes" INTEGER,
ADD COLUMN "width" INTEGER,
ADD COLUMN "height" INTEGER,
ADD COLUMN "thumbnail_size_bytes" INTEGER;

ALTER TABLE "asset_media"
ADD CONSTRAINT "asset_media_source_size_bytes_check"
CHECK ("source_size_bytes" IS NULL OR "source_size_bytes" > 0),
ADD CONSTRAINT "asset_media_width_check"
CHECK ("width" IS NULL OR "width" > 0),
ADD CONSTRAINT "asset_media_height_check"
CHECK ("height" IS NULL OR "height" > 0),
ADD CONSTRAINT "asset_media_thumbnail_size_bytes_check"
CHECK ("thumbnail_size_bytes" IS NULL OR "thumbnail_size_bytes" > 0);

CREATE UNIQUE INDEX "asset_media_thumbnail_storage_url_key"
ON "asset_media"("thumbnail_storage_url");
