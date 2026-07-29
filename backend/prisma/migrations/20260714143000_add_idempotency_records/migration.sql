CREATE TYPE "IdempotencyOperation" AS ENUM (
  'WALLET_TOP_UP',
  'WALLET_PAYMENT',
  'PAYMENT_MARK_AS_PAID'
);

CREATE TABLE "idempotency_records" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "user_id" UUID NOT NULL,
  "operation" "IdempotencyOperation" NOT NULL,
  "key" VARCHAR(128) NOT NULL,
  "request_hash" CHAR(64) NOT NULL,
  "response_body" JSONB,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "idempotency_records_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "idempotency_records"
  ADD CONSTRAINT "idempotency_records_user_id_fkey"
    FOREIGN KEY ("user_id") REFERENCES "users"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE UNIQUE INDEX "idempotency_records_user_id_operation_key_key"
  ON "idempotency_records"("user_id", "operation", "key");

CREATE INDEX "idempotency_records_created_at_idx"
  ON "idempotency_records"("created_at");
