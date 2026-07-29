ALTER TABLE "service_requests" ADD COLUMN "category_id" UUID;

CREATE TABLE "job_request_attribute_values" (
    "id" UUID NOT NULL,
    "service_request_id" UUID NOT NULL,
    "category_attribute_id" UUID NOT NULL,
    "value" JSONB NOT NULL,
    "normalized_text" VARCHAR(500),
    "normalized_number" DECIMAL(14,2),
    "normalized_boolean" BOOLEAN,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "job_request_attribute_values_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "job_request_attribute_values_service_request_id_category_attribute_id_key" ON "job_request_attribute_values"("service_request_id", "category_attribute_id");
CREATE INDEX "job_request_attribute_values_service_request_id_idx" ON "job_request_attribute_values"("service_request_id");
CREATE INDEX "job_request_attribute_values_category_attribute_id_idx" ON "job_request_attribute_values"("category_attribute_id");
CREATE INDEX "job_request_attribute_values_normalized_text_idx" ON "job_request_attribute_values"("normalized_text");
CREATE INDEX "job_request_attribute_values_normalized_number_idx" ON "job_request_attribute_values"("normalized_number");
CREATE INDEX "job_request_attribute_values_normalized_boolean_idx" ON "job_request_attribute_values"("normalized_boolean");
CREATE INDEX "service_requests_category_id_idx" ON "service_requests"("category_id");

ALTER TABLE "service_requests" ADD CONSTRAINT "service_requests_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "categories"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "job_request_attribute_values" ADD CONSTRAINT "job_request_attribute_values_service_request_id_fkey" FOREIGN KEY ("service_request_id") REFERENCES "service_requests"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "job_request_attribute_values" ADD CONSTRAINT "job_request_attribute_values_category_attribute_id_fkey" FOREIGN KEY ("category_attribute_id") REFERENCES "category_attributes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
