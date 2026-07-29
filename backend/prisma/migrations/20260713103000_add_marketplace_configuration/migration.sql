CREATE TYPE "MarketplaceMode" AS ENUM ('MULTI_SELLER', 'SINGLE_SELLER');

CREATE TYPE "CategoryStatus" AS ENUM ('ACTIVE', 'ARCHIVED');

CREATE TYPE "AttributeValueType" AS ENUM ('TEXT', 'NUMBER', 'SINGLE_SELECT', 'BOOLEAN', 'LOCATION', 'DIMENSION', 'JSON');

CREATE TABLE "marketplace_configs" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "listing_approval_required" BOOLEAN NOT NULL DEFAULT true,
  "seller_kyb_required" BOOLEAN NOT NULL DEFAULT true,
  "buyer_kyc_required" BOOLEAN NOT NULL DEFAULT false,
  "buyer_kyc_threshold_amount" DECIMAL(14, 2),
  "marketplace_mode" "MarketplaceMode" NOT NULL DEFAULT 'MULTI_SELLER',
  "default_currency" VARCHAR(3) NOT NULL DEFAULT 'IDR',
  "payment_simulation_mode" VARCHAR(40) NOT NULL DEFAULT 'WALLET',
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "marketplace_configs_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "categories" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "name" VARCHAR(120) NOT NULL,
  "slug" VARCHAR(140) NOT NULL,
  "description" VARCHAR(1000),
  "duration_unit" VARCHAR(40) NOT NULL DEFAULT 'day',
  "status" "CategoryStatus" NOT NULL DEFAULT 'ACTIVE',
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "categories_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "attribute_types" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "code" VARCHAR(80) NOT NULL,
  "name" VARCHAR(120) NOT NULL,
  "value_type" "AttributeValueType" NOT NULL,
  "description" VARCHAR(1000),
  "config_schema" JSONB,
  "is_active" BOOLEAN NOT NULL DEFAULT true,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "attribute_types_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "category_attributes" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "category_id" UUID NOT NULL,
  "attribute_type_id" UUID NOT NULL,
  "label" VARCHAR(140) NOT NULL,
  "is_required" BOOLEAN NOT NULL DEFAULT false,
  "is_filterable" BOOLEAN NOT NULL DEFAULT false,
  "options" JSONB,
  "validation" JSONB,
  "sort_order" INTEGER NOT NULL DEFAULT 0,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "category_attributes_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "categories_slug_key" ON "categories"("slug");
CREATE INDEX "categories_status_idx" ON "categories"("status");

CREATE UNIQUE INDEX "attribute_types_code_key" ON "attribute_types"("code");
CREATE INDEX "attribute_types_value_type_idx" ON "attribute_types"("value_type");
CREATE INDEX "attribute_types_is_active_idx" ON "attribute_types"("is_active");

CREATE UNIQUE INDEX "category_attributes_category_id_label_key" ON "category_attributes"("category_id", "label");
CREATE INDEX "category_attributes_category_id_idx" ON "category_attributes"("category_id");
CREATE INDEX "category_attributes_attribute_type_id_idx" ON "category_attributes"("attribute_type_id");
CREATE INDEX "category_attributes_category_id_is_filterable_idx" ON "category_attributes"("category_id", "is_filterable");

ALTER TABLE "category_attributes"
  ADD CONSTRAINT "category_attributes_category_id_fkey"
  FOREIGN KEY ("category_id")
  REFERENCES "categories"("id")
  ON DELETE CASCADE
  ON UPDATE CASCADE;

ALTER TABLE "category_attributes"
  ADD CONSTRAINT "category_attributes_attribute_type_id_fkey"
  FOREIGN KEY ("attribute_type_id")
  REFERENCES "attribute_types"("id")
  ON DELETE RESTRICT
  ON UPDATE CASCADE;
