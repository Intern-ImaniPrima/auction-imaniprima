ALTER TABLE "bids"
  ADD COLUMN "offered_start_at" TIMESTAMP(3),
  ADD COLUMN "offered_end_at" TIMESTAMP(3),
  ADD COLUMN "offer_snapshot" JSONB;

ALTER TABLE "bids" ADD CONSTRAINT "bids_offer_range_valid" CHECK (
  ("offered_start_at" IS NULL AND "offered_end_at" IS NULL) OR
  ("offered_start_at" IS NOT NULL AND "offered_end_at" IS NOT NULL
    AND "offered_start_at" < "offered_end_at")
);
