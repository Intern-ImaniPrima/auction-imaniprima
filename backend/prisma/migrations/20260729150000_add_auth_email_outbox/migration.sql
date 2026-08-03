CREATE TYPE "AuthEmailPurpose" AS ENUM (
  'EMAIL_VERIFICATION',
  'PASSWORD_RESET'
);

CREATE TYPE "AuthEmailOutboxStatus" AS ENUM (
  'PENDING',
  'PROCESSING',
  'SENT',
  'FAILED'
);

CREATE TABLE "auth_email_outbox_events" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "user_id" UUID NOT NULL,
  "purpose" "AuthEmailPurpose" NOT NULL,
  "status" "AuthEmailOutboxStatus" NOT NULL DEFAULT 'PENDING',
  "recipient_email" VARCHAR(180) NOT NULL,
  "recipient_name" VARCHAR(120) NOT NULL,
  "encrypted_token" TEXT NOT NULL,
  "token_key_version" INTEGER NOT NULL DEFAULT 1,
  "email_verification_token_id" UUID,
  "password_reset_token_id" UUID,
  "expires_at" TIMESTAMP(3) NOT NULL,
  "attempt_count" INTEGER NOT NULL DEFAULT 0,
  "available_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "locked_at" TIMESTAMP(3),
  "lock_token" UUID,
  "sent_at" TIMESTAMP(3),
  "message_id" VARCHAR(255),
  "last_error" VARCHAR(1000),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "auth_email_outbox_events_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "auth_email_outbox_events_attempt_count_check"
    CHECK ("attempt_count" >= 0),
  CONSTRAINT "auth_email_outbox_events_token_key_version_check"
    CHECK ("token_key_version" = 1),
  CONSTRAINT "auth_email_outbox_events_purpose_token_check"
    CHECK (
      (
        "purpose" = 'EMAIL_VERIFICATION'
        AND "password_reset_token_id" IS NULL
      )
      OR
      (
        "purpose" = 'PASSWORD_RESET'
        AND "email_verification_token_id" IS NULL
      )
    ),
  CONSTRAINT "auth_email_outbox_events_lock_check"
    CHECK (
      (
        "status" = 'PROCESSING'
        AND "locked_at" IS NOT NULL
        AND "lock_token" IS NOT NULL
      )
      OR
      (
        "status" <> 'PROCESSING'
        AND "locked_at" IS NULL
        AND "lock_token" IS NULL
      )
    ),
  CONSTRAINT "auth_email_outbox_events_sent_check"
    CHECK (
      ("status" = 'SENT' AND "sent_at" IS NOT NULL)
      OR
      ("status" <> 'SENT' AND "sent_at" IS NULL)
    )
);

CREATE UNIQUE INDEX "auth_email_outbox_events_email_verification_token_id_key"
  ON "auth_email_outbox_events"("email_verification_token_id");

CREATE UNIQUE INDEX "auth_email_outbox_events_password_reset_token_id_key"
  ON "auth_email_outbox_events"("password_reset_token_id");

CREATE INDEX "auth_email_outbox_events_status_available_at_idx"
  ON "auth_email_outbox_events"("status", "available_at");

CREATE INDEX "auth_email_outbox_events_status_locked_at_idx"
  ON "auth_email_outbox_events"("status", "locked_at");

CREATE INDEX "auth_email_outbox_events_status_sent_at_idx"
  ON "auth_email_outbox_events"("status", "sent_at");

CREATE INDEX "auth_email_outbox_events_status_updated_at_idx"
  ON "auth_email_outbox_events"("status", "updated_at");

CREATE INDEX "auth_email_outbox_events_user_id_purpose_created_at_idx"
  ON "auth_email_outbox_events"("user_id", "purpose", "created_at");

CREATE INDEX "auth_email_outbox_events_created_at_idx"
  ON "auth_email_outbox_events"("created_at");

ALTER TABLE "auth_email_outbox_events"
  ADD CONSTRAINT "auth_email_outbox_events_user_id_fkey"
  FOREIGN KEY ("user_id")
  REFERENCES "users"("id")
  ON DELETE CASCADE
  ON UPDATE CASCADE;

ALTER TABLE "auth_email_outbox_events"
  ADD CONSTRAINT "auth_email_outbox_events_email_verification_token_id_fkey"
  FOREIGN KEY ("email_verification_token_id")
  REFERENCES "email_verification_tokens"("id")
  ON DELETE SET NULL
  ON UPDATE CASCADE;

ALTER TABLE "auth_email_outbox_events"
  ADD CONSTRAINT "auth_email_outbox_events_password_reset_token_id_fkey"
  FOREIGN KEY ("password_reset_token_id")
  REFERENCES "password_reset_tokens"("id")
  ON DELETE SET NULL
  ON UPDATE CASCADE;
