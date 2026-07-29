CREATE EXTENSION IF NOT EXISTS btree_gist;

ALTER TABLE "asset_availabilities"
ADD CONSTRAINT "asset_availabilities_valid_schedule"
CHECK ("start_at" < "end_at");

ALTER TABLE "asset_availabilities"
ADD CONSTRAINT "asset_availabilities_no_active_schedule_overlap"
EXCLUDE USING GIST (
  "asset_id" WITH =,
  tsrange("start_at", "end_at", '[)') WITH &&
)
WHERE (
  "status" IN (
    'AVAILABLE'::"AvailabilityStatus",
    'RESERVED'::"AvailabilityStatus",
    'BLOCKED'::"AvailabilityStatus"
  )
);
