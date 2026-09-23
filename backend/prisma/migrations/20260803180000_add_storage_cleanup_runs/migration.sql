ALTER TYPE "IdempotencyOperation" ADD VALUE 'STORAGE_CLEANUP';

CREATE TYPE "StorageCleanupNamespace" AS ENUM ('LISTINGS', 'VERIFICATIONS');
CREATE TYPE "StorageCleanupMode" AS ENUM ('DELETE', 'DRY_RUN');
CREATE TYPE "StorageCleanupTrigger" AS ENUM ('ADMIN', 'SCHEDULED');
CREATE TYPE "StorageCleanupRunStatus" AS ENUM ('RUNNING', 'SUCCEEDED', 'PARTIAL', 'FAILED');

CREATE TABLE "storage_cleanup_runs" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "namespace" "StorageCleanupNamespace" NOT NULL,
    "mode" "StorageCleanupMode" NOT NULL,
    "trigger" "StorageCleanupTrigger" NOT NULL,
    "status" "StorageCleanupRunStatus" NOT NULL DEFAULT 'RUNNING',
    "actor_id" UUID,
    "minimum_age_hours" DOUBLE PRECISION NOT NULL,
    "batch_size" INTEGER NOT NULL,
    "cutoff" TIMESTAMP(3),
    "scanned" INTEGER,
    "eligible" INTEGER,
    "orphaned" INTEGER,
    "planned" INTEGER,
    "attempted" INTEGER,
    "deleted" INTEGER,
    "already_missing" INTEGER,
    "failed" INTEGER,
    "deferred" INTEGER,
    "failure_code" VARCHAR(100),
    "started_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "storage_cleanup_runs_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "storage_cleanup_runs_minimum_age_hours_check" CHECK ("minimum_age_hours" > 0),
    CONSTRAINT "storage_cleanup_runs_batch_size_check" CHECK ("batch_size" BETWEEN 1 AND 10000),
    CONSTRAINT "storage_cleanup_runs_scanned_check" CHECK ("scanned" IS NULL OR "scanned" >= 0),
    CONSTRAINT "storage_cleanup_runs_eligible_check" CHECK ("eligible" IS NULL OR "eligible" >= 0),
    CONSTRAINT "storage_cleanup_runs_orphaned_check" CHECK ("orphaned" IS NULL OR "orphaned" >= 0),
    CONSTRAINT "storage_cleanup_runs_planned_check" CHECK ("planned" IS NULL OR "planned" >= 0),
    CONSTRAINT "storage_cleanup_runs_attempted_check" CHECK ("attempted" IS NULL OR "attempted" >= 0),
    CONSTRAINT "storage_cleanup_runs_deleted_check" CHECK ("deleted" IS NULL OR "deleted" >= 0),
    CONSTRAINT "storage_cleanup_runs_already_missing_check" CHECK ("already_missing" IS NULL OR "already_missing" >= 0),
    CONSTRAINT "storage_cleanup_runs_failed_check" CHECK ("failed" IS NULL OR "failed" >= 0),
    CONSTRAINT "storage_cleanup_runs_deferred_check" CHECK ("deferred" IS NULL OR "deferred" >= 0)
);

CREATE INDEX "storage_cleanup_runs_namespace_started_at_idx"
ON "storage_cleanup_runs"("namespace", "started_at");

CREATE INDEX "storage_cleanup_runs_status_started_at_idx"
ON "storage_cleanup_runs"("status", "started_at");

CREATE INDEX "storage_cleanup_runs_trigger_started_at_idx"
ON "storage_cleanup_runs"("trigger", "started_at");

CREATE INDEX "storage_cleanup_runs_actor_id_started_at_idx"
ON "storage_cleanup_runs"("actor_id", "started_at");

ALTER TABLE "storage_cleanup_runs"
ADD CONSTRAINT "storage_cleanup_runs_actor_id_fkey"
FOREIGN KEY ("actor_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
