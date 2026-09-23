ALTER TYPE "OrderTimelineEventType" ADD VALUE 'EVIDENCE_ADDED';
ALTER TYPE "OrderTimelineEventType" ADD VALUE 'EVIDENCE_REMOVED';

CREATE TABLE "fulfillment_evidence" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "target_type" "PaymentTargetType" NOT NULL,
  "order_id" UUID,
  "rental_order_id" UUID,
  "uploader_id" UUID NOT NULL,
  "storage_url" VARCHAR(500) NOT NULL,
  "original_name" VARCHAR(255) NOT NULL,
  "mime_type" VARCHAR(100) NOT NULL,
  "size_bytes" INTEGER NOT NULL,
  "note" VARCHAR(500),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "fulfillment_evidence_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "fulfillment_evidence_positive_size" CHECK ("size_bytes" > 0),
  CONSTRAINT "fulfillment_evidence_target_matches_relation" CHECK (
    (
      "target_type" = 'AUCTION_ORDER'
      AND "order_id" IS NOT NULL
      AND "rental_order_id" IS NULL
    )
    OR
    (
      "target_type" = 'RENTAL_ORDER'
      AND "order_id" IS NULL
      AND "rental_order_id" IS NOT NULL
    )
  )
);

CREATE UNIQUE INDEX "fulfillment_evidence_storage_url_key"
  ON "fulfillment_evidence"("storage_url");
CREATE INDEX "fulfillment_evidence_target_type_idx"
  ON "fulfillment_evidence"("target_type");
CREATE INDEX "fulfillment_evidence_order_id_created_at_idx"
  ON "fulfillment_evidence"("order_id", "created_at");
CREATE INDEX "fulfillment_evidence_rental_order_id_created_at_idx"
  ON "fulfillment_evidence"("rental_order_id", "created_at");
CREATE INDEX "fulfillment_evidence_uploader_id_idx"
  ON "fulfillment_evidence"("uploader_id");
CREATE INDEX "fulfillment_evidence_created_at_idx"
  ON "fulfillment_evidence"("created_at");

ALTER TABLE "fulfillment_evidence"
  ADD CONSTRAINT "fulfillment_evidence_order_id_fkey"
    FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT "fulfillment_evidence_rental_order_id_fkey"
    FOREIGN KEY ("rental_order_id") REFERENCES "rental_orders"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT "fulfillment_evidence_uploader_id_fkey"
    FOREIGN KEY ("uploader_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
