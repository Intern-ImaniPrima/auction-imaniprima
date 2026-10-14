CREATE TABLE "user_mfa" (
    "user_id" UUID NOT NULL,
    "secret_encrypted" TEXT,
    "enabled_at" TIMESTAMP(3),
    "pending_encrypted" TEXT,
    "pending_expires_at" TIMESTAMP(3),
    "pending_session_id" UUID,
    "last_used_time_step" INTEGER,
    "recovery_code_hashes" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "failed_attempts" INTEGER NOT NULL DEFAULT 0,
    "blocked_until" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "user_mfa_pkey" PRIMARY KEY ("user_id"),
    CONSTRAINT "user_mfa_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "user_mfa_attempts_nonnegative" CHECK ("failed_attempts" >= 0)
);

ALTER TABLE "refresh_tokens" ADD COLUMN "mfa_verified_at" TIMESTAMP(3);
