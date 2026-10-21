CREATE TABLE "chat_conversations" (
  "id" UUID NOT NULL,
  "buyer_id" UUID NOT NULL REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "seller_id" UUID NOT NULL REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "buyer_blocked" BOOLEAN NOT NULL DEFAULT false,
  "seller_blocked" BOOLEAN NOT NULL DEFAULT false,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "last_message_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "chat_conversations_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "chat_distinct_participants" CHECK ("buyer_id" <> "seller_id")
);
CREATE UNIQUE INDEX "chat_conversations_buyer_id_seller_id_key" ON "chat_conversations"("buyer_id", "seller_id");
CREATE INDEX "chat_conversations_buyer_id_last_message_at_idx" ON "chat_conversations"("buyer_id", "last_message_at");
CREATE INDEX "chat_conversations_seller_id_last_message_at_idx" ON "chat_conversations"("seller_id", "last_message_at");
CREATE TABLE "chat_messages" (
  "id" UUID NOT NULL,
  "sequence" SERIAL NOT NULL,
  "conversation_id" UUID NOT NULL REFERENCES "chat_conversations"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "sender_id" UUID NOT NULL REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "client_message_id" UUID NOT NULL,
  "body" VARCHAR(2000) NOT NULL,
  "listing_id" UUID,
  "listing_name" VARCHAR(180),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "read_at" TIMESTAMP(3),
  CONSTRAINT "chat_messages_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "chat_nonempty_message" CHECK (length(trim("body")) > 0)
);
CREATE UNIQUE INDEX "chat_messages_sequence_key" ON "chat_messages"("sequence");
CREATE UNIQUE INDEX "chat_messages_conversation_id_sender_id_client_message_id_key" ON "chat_messages"("conversation_id", "sender_id", "client_message_id");
CREATE INDEX "chat_messages_conversation_id_sequence_idx" ON "chat_messages"("conversation_id", "sequence");
CREATE INDEX "chat_messages_conversation_id_read_at_sender_id_idx" ON "chat_messages"("conversation_id", "read_at", "sender_id");
