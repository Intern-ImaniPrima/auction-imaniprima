CREATE TYPE "ListingLocationMode" AS ENUM ('FIXED', 'MOVING');

ALTER TABLE "assets"
  ADD COLUMN "location_mode" "ListingLocationMode" NOT NULL DEFAULT 'FIXED',
  ADD COLUMN "location_latitude" DECIMAL(9,6),
  ADD COLUMN "location_longitude" DECIMAL(9,6),
  ADD CONSTRAINT "assets_valid_map_point" CHECK (
    ("location_latitude" IS NULL AND "location_longitude" IS NULL)
    OR (
      "location_latitude" IS NOT NULL AND "location_longitude" IS NOT NULL
      AND "location_latitude" BETWEEN -90 AND 90
      AND "location_longitude" BETWEEN -180 AND 180
    )
  );

-- Preserve existing tracking. Do not invent pins from address centroids or rewrite order snapshots.
UPDATE "assets" AS asset
SET "location_mode" = 'MOVING'
WHERE EXISTS (
  SELECT 1 FROM "tracking_units" AS unit
  WHERE unit."asset_id" = asset."id" AND unit."retired_at" IS NULL
);
