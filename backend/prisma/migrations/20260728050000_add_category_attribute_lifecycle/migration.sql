ALTER TABLE "category_attributes"
ADD COLUMN "is_active" BOOLEAN NOT NULL DEFAULT true;

CREATE INDEX "category_attributes_category_id_is_active_idx"
ON "category_attributes"("category_id", "is_active");
