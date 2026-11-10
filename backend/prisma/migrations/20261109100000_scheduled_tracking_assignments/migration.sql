CREATE TABLE "tracking_assignments" (
  "id" UUID NOT NULL,
  "unit_id" UUID NOT NULL,
  "order_id" UUID,
  "rental_order_id" UUID,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "tracking_assignments_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "tracking_assignments_one_target" CHECK (num_nonnulls("order_id", "rental_order_id") = 1),
  CONSTRAINT "tracking_assignments_unit_id_fkey" FOREIGN KEY ("unit_id") REFERENCES "tracking_units"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "tracking_assignments_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "tracking_assignments_rental_order_id_fkey" FOREIGN KEY ("rental_order_id") REFERENCES "rental_orders"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "tracking_assignments_unit_id_order_id_key" ON "tracking_assignments"("unit_id", "order_id");
CREATE UNIQUE INDEX "tracking_assignments_unit_id_rental_order_id_key" ON "tracking_assignments"("unit_id", "rental_order_id");
CREATE INDEX "tracking_assignments_order_id_idx" ON "tracking_assignments"("order_id");
CREATE INDEX "tracking_assignments_rental_order_id_idx" ON "tracking_assignments"("rental_order_id");

-- Reuse the unit UUID as this first assignment's UUID: deterministic and no extension required.
INSERT INTO "tracking_assignments" ("id", "unit_id", "order_id", "rental_order_id", "created_at")
SELECT "id", "id", "order_id", "rental_order_id", "created_at"
FROM "tracking_units" WHERE "order_id" IS NOT NULL OR "rental_order_id" IS NOT NULL;
