-- Admin chooses which categories describe movable units that Sellers may track.
ALTER TABLE "categories" ADD COLUMN "tracking_enabled" BOOLEAN NOT NULL DEFAULT false;

-- Categories that already carry active simulated tracking units keep working.
UPDATE "categories"
SET "tracking_enabled" = true
WHERE "id" IN (
  SELECT DISTINCT "assets"."category_id"
  FROM "tracking_units"
  JOIN "assets" ON "assets"."id" = "tracking_units"."asset_id"
  WHERE "tracking_units"."retired_at" IS NULL AND "assets"."category_id" IS NOT NULL
);
