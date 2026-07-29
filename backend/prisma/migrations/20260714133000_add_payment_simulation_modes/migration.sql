CREATE TYPE "PaymentSimulationMode" AS ENUM ('WALLET', 'MARK_AS_PAID');

ALTER TABLE "marketplace_configs"
  ALTER COLUMN "payment_simulation_mode" DROP DEFAULT,
  ALTER COLUMN "payment_simulation_mode" TYPE "PaymentSimulationMode"
    USING ("payment_simulation_mode"::text::"PaymentSimulationMode"),
  ALTER COLUMN "payment_simulation_mode" SET DEFAULT 'WALLET';

ALTER TABLE "payments"
  ADD COLUMN "marked_paid_by_id" UUID,
  ADD COLUMN "simulation_mode" "PaymentSimulationMode" NOT NULL DEFAULT 'WALLET',
  ADD COLUMN "marked_paid_note" VARCHAR(1000),
  ALTER COLUMN "wallet_id" DROP NOT NULL;

ALTER TABLE "payments"
  ADD CONSTRAINT "payments_marked_paid_by_id_fkey"
    FOREIGN KEY ("marked_paid_by_id") REFERENCES "users"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "payments"
  ADD CONSTRAINT "payments_simulation_source_check"
    CHECK (
      ("simulation_mode" = 'WALLET' AND "wallet_id" IS NOT NULL AND "marked_paid_by_id" IS NULL)
      OR
      ("simulation_mode" = 'MARK_AS_PAID' AND "wallet_id" IS NULL AND "marked_paid_by_id" IS NOT NULL)
    );

CREATE INDEX "payments_marked_paid_by_id_idx" ON "payments"("marked_paid_by_id");
CREATE INDEX "payments_simulation_mode_idx" ON "payments"("simulation_mode");
