CREATE TABLE "user_password_throttles" (
    "user_id" UUID NOT NULL,
    "failed_attempts" INTEGER NOT NULL DEFAULT 0,
    "window_started_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "blocked_until" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "user_password_throttles_pkey" PRIMARY KEY ("user_id"),
    CONSTRAINT "user_password_throttles_attempts_check" CHECK ("failed_attempts" BETWEEN 0 AND 5)
);

ALTER TABLE "user_password_throttles" ADD CONSTRAINT "user_password_throttles_user_id_fkey"
    FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
