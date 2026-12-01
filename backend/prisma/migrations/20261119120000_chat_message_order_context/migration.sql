-- Optional order context on chat messages: which rental or reverse-auction order a message is about.
ALTER TABLE "chat_messages"
  ADD COLUMN "order_type" "PaymentTargetType",
  ADD COLUMN "order_id" UUID,
  ADD COLUMN "order_label" VARCHAR(180);

-- Type and id are set together or not at all.
ALTER TABLE "chat_messages"
  ADD CONSTRAINT "chat_messages_order_context_complete"
  CHECK (("order_type" IS NULL) = ("order_id" IS NULL));
