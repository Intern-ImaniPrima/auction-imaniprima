ALTER TABLE "assets"
ADD COLUMN "category_id" UUID;

CREATE TABLE "listing_attribute_values" (
  "id" UUID NOT NULL,
  "asset_id" UUID NOT NULL,
  "category_attribute_id" UUID NOT NULL,
  "value" JSONB NOT NULL,
  "normalized_text" VARCHAR(500),
  "normalized_number" DECIMAL(14, 2),
  "normalized_boolean" BOOLEAN,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "listing_attribute_values_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "assets_category_id_idx" ON "assets"("category_id");

CREATE UNIQUE INDEX "listing_attribute_values_asset_id_category_attribute_id_key"
ON "listing_attribute_values"("asset_id", "category_attribute_id");

CREATE INDEX "listing_attribute_values_asset_id_idx"
ON "listing_attribute_values"("asset_id");

CREATE INDEX "listing_attribute_values_category_attribute_id_idx"
ON "listing_attribute_values"("category_attribute_id");

CREATE INDEX "listing_attribute_values_normalized_text_idx"
ON "listing_attribute_values"("normalized_text");

CREATE INDEX "listing_attribute_values_normalized_number_idx"
ON "listing_attribute_values"("normalized_number");

CREATE INDEX "listing_attribute_values_normalized_boolean_idx"
ON "listing_attribute_values"("normalized_boolean");

ALTER TABLE "assets"
ADD CONSTRAINT "assets_category_id_fkey"
FOREIGN KEY ("category_id")
REFERENCES "categories"("id")
ON DELETE SET NULL
ON UPDATE CASCADE;

ALTER TABLE "listing_attribute_values"
ADD CONSTRAINT "listing_attribute_values_asset_id_fkey"
FOREIGN KEY ("asset_id")
REFERENCES "assets"("id")
ON DELETE CASCADE
ON UPDATE CASCADE;

ALTER TABLE "listing_attribute_values"
ADD CONSTRAINT "listing_attribute_values_category_attribute_id_fkey"
FOREIGN KEY ("category_attribute_id")
REFERENCES "category_attributes"("id")
ON DELETE RESTRICT
ON UPDATE CASCADE;
