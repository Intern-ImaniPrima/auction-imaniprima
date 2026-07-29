ALTER TABLE "rental_orders"
ADD COLUMN "specification_snapshot" JSONB;

ALTER TABLE "orders"
ADD COLUMN "specification_snapshot" JSONB;

CREATE FUNCTION "_migration_listing_specification_snapshot"("listing_id" UUID)
RETURNS JSONB
LANGUAGE SQL
STABLE
AS $$
  SELECT jsonb_build_object(
    'id', asset.id,
    'categoryId', asset.category_id,
    'name', asset.name,
    'description', asset.description,
    'assetType', asset.asset_type,
    'status', asset.status,
    'baseLocation', asset.base_location,
    'serviceArea', asset.service_area,
    'capacityValue', asset.capacity_value,
    'capacityUnit', asset.capacity_unit,
    'metadata', asset.metadata,
    'category',
      CASE
        WHEN category.id IS NULL THEN NULL
        ELSE jsonb_build_object(
          'id', category.id,
          'name', category.name,
          'slug', category.slug,
          'durationUnit', category.duration_unit,
          'status', category.status
        )
      END,
    'attributes',
      COALESCE(
        (
          SELECT jsonb_agg(
            jsonb_build_object(
              'categoryAttributeId', attribute_value.category_attribute_id,
              'label', category_attribute.label,
              'isRequired', category_attribute.is_required,
              'isFilterable', category_attribute.is_filterable,
              'isActive', category_attribute.is_active,
              'sortOrder', category_attribute.sort_order,
              'options', category_attribute.options,
              'validation', category_attribute.validation,
              'attributeType', jsonb_build_object(
                'id', attribute_type.id,
                'code', attribute_type.code,
                'name', attribute_type.name,
                'valueType', attribute_type.value_type
              ),
              'value', attribute_value.value
            )
            ORDER BY
              category_attribute.sort_order,
              category_attribute.label,
              attribute_value.category_attribute_id
          )
          FROM "listing_attribute_values" AS attribute_value
          JOIN "category_attributes" AS category_attribute
            ON category_attribute.id = attribute_value.category_attribute_id
          JOIN "attribute_types" AS attribute_type
            ON attribute_type.id = category_attribute.attribute_type_id
          WHERE attribute_value.asset_id = asset.id
        ),
        '[]'::jsonb
      )
  )
  FROM "assets" AS asset
  LEFT JOIN "categories" AS category
    ON category.id = asset.category_id
  WHERE asset.id = listing_id;
$$;

CREATE FUNCTION "_migration_request_specification_snapshot"("request_id" UUID)
RETURNS JSONB
LANGUAGE SQL
STABLE
AS $$
  SELECT jsonb_build_object(
    'id', request.id,
    'categoryId', request.category_id,
    'requestType', request.request_type,
    'title', request.title,
    'description', request.description,
    'originLocation', request.origin_location,
    'destinationLocation', request.destination_location,
    'startAt', request.start_at,
    'endAt', request.end_at,
    'maxBudget', request.max_budget,
    'currency', request.currency,
    'status', request.status,
    'metadata', request.metadata,
    'category',
      CASE
        WHEN category.id IS NULL THEN NULL
        ELSE jsonb_build_object(
          'id', category.id,
          'name', category.name,
          'slug', category.slug,
          'durationUnit', category.duration_unit,
          'status', category.status
        )
      END,
    'attributes',
      COALESCE(
        (
          SELECT jsonb_agg(
            jsonb_build_object(
              'categoryAttributeId', attribute_value.category_attribute_id,
              'label', category_attribute.label,
              'isRequired', category_attribute.is_required,
              'isFilterable', category_attribute.is_filterable,
              'isActive', category_attribute.is_active,
              'sortOrder', category_attribute.sort_order,
              'options', category_attribute.options,
              'validation', category_attribute.validation,
              'attributeType', jsonb_build_object(
                'id', attribute_type.id,
                'code', attribute_type.code,
                'name', attribute_type.name,
                'valueType', attribute_type.value_type
              ),
              'value', attribute_value.value
            )
            ORDER BY
              category_attribute.sort_order,
              category_attribute.label,
              attribute_value.category_attribute_id
          )
          FROM "job_request_attribute_values" AS attribute_value
          JOIN "category_attributes" AS category_attribute
            ON category_attribute.id = attribute_value.category_attribute_id
          JOIN "attribute_types" AS attribute_type
            ON attribute_type.id = category_attribute.attribute_type_id
          WHERE attribute_value.service_request_id = request.id
        ),
        '[]'::jsonb
      )
  )
  FROM "service_requests" AS request
  LEFT JOIN "categories" AS category
    ON category.id = request.category_id
  WHERE request.id = request_id;
$$;

CREATE FUNCTION "_migration_availability_specification_snapshot"("availability_id" UUID)
RETURNS JSONB
LANGUAGE SQL
STABLE
AS $$
  SELECT jsonb_build_object(
    'id', availability.id,
    'assetId', availability.asset_id,
    'startAt', availability.start_at,
    'endAt', availability.end_at,
    'priceAmount', availability.price_amount,
    'currency', availability.currency,
    'notes', availability.notes
  )
  FROM "asset_availabilities" AS availability
  WHERE availability.id = availability_id;
$$;

UPDATE "rental_orders" AS rental_order
SET "specification_snapshot" = jsonb_build_object(
  'version', 1,
  'capturedAt', rental_order.created_at,
  'listing', "_migration_listing_specification_snapshot"(rental_order.asset_id),
  'request', NULL,
  'availability', "_migration_availability_specification_snapshot"(rental_order.availability_id)
);

UPDATE "orders" AS auction_order
SET "specification_snapshot" = jsonb_build_object(
  'version', 1,
  'capturedAt', auction_order.created_at,
  'listing', "_migration_listing_specification_snapshot"(auction_order.asset_id),
  'request', "_migration_request_specification_snapshot"(auction_order.service_request_id),
  'availability', "_migration_availability_specification_snapshot"(auction_order.availability_id)
);

DROP FUNCTION "_migration_listing_specification_snapshot"(UUID);
DROP FUNCTION "_migration_request_specification_snapshot"(UUID);
DROP FUNCTION "_migration_availability_specification_snapshot"(UUID);

ALTER TABLE "rental_orders"
ALTER COLUMN "specification_snapshot" SET NOT NULL;

ALTER TABLE "orders"
ALTER COLUMN "specification_snapshot" SET NOT NULL;

CREATE FUNCTION "prevent_specification_snapshot_mutation"()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.specification_snapshot IS DISTINCT FROM OLD.specification_snapshot THEN
    RAISE EXCEPTION 'specification_snapshot is immutable once created'
      USING ERRCODE = 'check_violation';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER "rental_orders_immutable_specification_snapshot"
BEFORE UPDATE OF "specification_snapshot" ON "rental_orders"
FOR EACH ROW
EXECUTE FUNCTION "prevent_specification_snapshot_mutation"();

CREATE TRIGGER "orders_immutable_specification_snapshot"
BEFORE UPDATE OF "specification_snapshot" ON "orders"
FOR EACH ROW
EXECUTE FUNCTION "prevent_specification_snapshot_mutation"();
