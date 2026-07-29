CREATE TYPE "NotificationOutboxStatus" AS ENUM (
  'PENDING',
  'PROCESSING',
  'PUBLISHED',
  'FAILED'
);

CREATE TABLE "notification_outbox_events" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "notification_id" UUID NOT NULL,
  "status" "NotificationOutboxStatus" NOT NULL DEFAULT 'PENDING',
  "attempt_count" INTEGER NOT NULL DEFAULT 0,
  "available_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "locked_at" TIMESTAMP(3),
  "published_at" TIMESTAMP(3),
  "last_error" VARCHAR(1000),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "notification_outbox_events_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "notification_outbox_events_notification_id_key"
  ON "notification_outbox_events"("notification_id");

CREATE INDEX "notification_outbox_events_status_available_at_idx"
  ON "notification_outbox_events"("status", "available_at");

CREATE INDEX "notification_outbox_events_status_locked_at_idx"
  ON "notification_outbox_events"("status", "locked_at");

CREATE INDEX "notification_outbox_events_created_at_idx"
  ON "notification_outbox_events"("created_at");

ALTER TABLE "notification_outbox_events"
  ADD CONSTRAINT "notification_outbox_events_notification_id_fkey"
  FOREIGN KEY ("notification_id")
  REFERENCES "notifications"("id")
  ON DELETE CASCADE
  ON UPDATE CASCADE;
