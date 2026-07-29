CREATE INDEX "notification_outbox_events_status_published_at_idx"
  ON "notification_outbox_events"("status", "published_at");

CREATE INDEX "notification_outbox_events_status_created_at_idx"
  ON "notification_outbox_events"("status", "created_at");
