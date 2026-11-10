ALTER TABLE "asset_availabilities"
  ADD COLUMN "supply_snapshot" JSONB,
  ADD CONSTRAINT "asset_availabilities_supply_snapshot_array"
    CHECK ("supply_snapshot" IS NULL OR jsonb_typeof("supply_snapshot") = 'array');

COMMENT ON COLUMN "asset_availabilities"."supply_snapshot" IS
  'Originally published supply consumed by a single-unit reverse reservation. Empty array means private-only; NULL preserves legacy release behavior.';
