CREATE TYPE "OrderTimelineEventType" AS ENUM ('CREATED', 'PAYMENT_PENDING', 'PAYMENT_SUCCEEDED', 'STATUS_CHANGED', 'CONFIRMED', 'CANCELLED', 'COMPLETED');

CREATE TABLE "order_timeline_events" (
    "id" UUID NOT NULL,
    "target_type" "PaymentTargetType" NOT NULL,
    "order_id" UUID,
    "rental_order_id" UUID,
    "actor_id" UUID,
    "event_type" "OrderTimelineEventType" NOT NULL,
    "from_status" VARCHAR(60),
    "to_status" VARCHAR(60),
    "title" VARCHAR(160) NOT NULL,
    "message" VARCHAR(1000) NOT NULL,
    "metadata" JSONB,
    "occurred_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "order_timeline_events_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "order_timeline_events_single_target_check" CHECK (
        ("target_type" = 'AUCTION_ORDER' AND "order_id" IS NOT NULL AND "rental_order_id" IS NULL)
        OR
        ("target_type" = 'RENTAL_ORDER' AND "rental_order_id" IS NOT NULL AND "order_id" IS NULL)
    )
);

CREATE INDEX "order_timeline_events_target_type_idx" ON "order_timeline_events"("target_type");
CREATE INDEX "order_timeline_events_order_id_idx" ON "order_timeline_events"("order_id");
CREATE INDEX "order_timeline_events_rental_order_id_idx" ON "order_timeline_events"("rental_order_id");
CREATE INDEX "order_timeline_events_actor_id_idx" ON "order_timeline_events"("actor_id");
CREATE INDEX "order_timeline_events_event_type_idx" ON "order_timeline_events"("event_type");
CREATE INDEX "order_timeline_events_occurred_at_idx" ON "order_timeline_events"("occurred_at");

ALTER TABLE "order_timeline_events" ADD CONSTRAINT "order_timeline_events_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "order_timeline_events" ADD CONSTRAINT "order_timeline_events_rental_order_id_fkey" FOREIGN KEY ("rental_order_id") REFERENCES "rental_orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "order_timeline_events" ADD CONSTRAINT "order_timeline_events_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
