ALTER TABLE "storage_cleanup_runs"
ADD COLUMN "worker_id" VARCHAR(100),
ADD COLUMN "heartbeat_at" TIMESTAMP(3),
ADD COLUMN "lease_expires_at" TIMESTAMP(3);

UPDATE "storage_cleanup_runs"
SET
    "status" = 'FAILED',
    "completed_at" = CURRENT_TIMESTAMP,
    "failure_code" = 'LEASE_MIGRATION_RECOVERY'
WHERE "status" = 'RUNNING';

ALTER TABLE "storage_cleanup_runs"
ADD CONSTRAINT "storage_cleanup_runs_active_lease_check"
CHECK (
    "status" <> 'RUNNING'
    OR (
        "worker_id" IS NOT NULL
        AND "heartbeat_at" IS NOT NULL
        AND "lease_expires_at" IS NOT NULL
    )
);

CREATE UNIQUE INDEX "storage_cleanup_runs_running_namespace_key"
ON "storage_cleanup_runs"("namespace")
WHERE "status" = 'RUNNING';

CREATE INDEX "storage_cleanup_runs_namespace_status_lease_expires_at_idx"
ON "storage_cleanup_runs"("namespace", "status", "lease_expires_at");
