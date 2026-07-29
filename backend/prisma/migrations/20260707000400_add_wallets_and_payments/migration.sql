CREATE TYPE "WalletTransactionType" AS ENUM ('TOP_UP', 'PAYMENT', 'REFUND');

CREATE TYPE "WalletTransactionStatus" AS ENUM ('SUCCEEDED', 'FAILED');

CREATE TYPE "PaymentTargetType" AS ENUM ('AUCTION_ORDER', 'RENTAL_ORDER');

CREATE TYPE "PaymentStatus" AS ENUM ('PENDING', 'SUCCEEDED', 'FAILED');

CREATE TABLE "wallets" (
  "id" UUID NOT NULL,
  "user_id" UUID NOT NULL,
  "balance" DECIMAL(14, 2) NOT NULL DEFAULT 0,
  "currency" VARCHAR(3) NOT NULL DEFAULT 'IDR',
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "wallets_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "payments" (
  "id" UUID NOT NULL,
  "payer_id" UUID NOT NULL,
  "wallet_id" UUID NOT NULL,
  "target_type" "PaymentTargetType" NOT NULL,
  "order_id" UUID,
  "rental_order_id" UUID,
  "amount" DECIMAL(14, 2) NOT NULL,
  "currency" VARCHAR(3) NOT NULL DEFAULT 'IDR',
  "status" "PaymentStatus" NOT NULL DEFAULT 'PENDING',
  "paid_at" TIMESTAMP(3),
  "failed_reason" VARCHAR(1000),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "payments_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "wallet_transactions" (
  "id" UUID NOT NULL,
  "wallet_id" UUID NOT NULL,
  "user_id" UUID NOT NULL,
  "payment_id" UUID,
  "type" "WalletTransactionType" NOT NULL,
  "status" "WalletTransactionStatus" NOT NULL DEFAULT 'SUCCEEDED',
  "amount" DECIMAL(14, 2) NOT NULL,
  "currency" VARCHAR(3) NOT NULL DEFAULT 'IDR',
  "balance_before" DECIMAL(14, 2) NOT NULL,
  "balance_after" DECIMAL(14, 2) NOT NULL,
  "description" VARCHAR(1000),
  "reference_type" VARCHAR(60),
  "reference_id" UUID,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "wallet_transactions_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "wallets_user_id_key" ON "wallets"("user_id");
CREATE INDEX "wallets_currency_idx" ON "wallets"("currency");

CREATE UNIQUE INDEX "payments_order_id_key" ON "payments"("order_id");
CREATE UNIQUE INDEX "payments_rental_order_id_key" ON "payments"("rental_order_id");
CREATE INDEX "payments_payer_id_idx" ON "payments"("payer_id");
CREATE INDEX "payments_wallet_id_idx" ON "payments"("wallet_id");
CREATE INDEX "payments_target_type_idx" ON "payments"("target_type");
CREATE INDEX "payments_status_idx" ON "payments"("status");
CREATE INDEX "payments_created_at_idx" ON "payments"("created_at");

CREATE INDEX "wallet_transactions_wallet_id_idx" ON "wallet_transactions"("wallet_id");
CREATE INDEX "wallet_transactions_user_id_idx" ON "wallet_transactions"("user_id");
CREATE INDEX "wallet_transactions_payment_id_idx" ON "wallet_transactions"("payment_id");
CREATE INDEX "wallet_transactions_type_idx" ON "wallet_transactions"("type");
CREATE INDEX "wallet_transactions_status_idx" ON "wallet_transactions"("status");
CREATE INDEX "wallet_transactions_created_at_idx" ON "wallet_transactions"("created_at");

ALTER TABLE "wallets"
  ADD CONSTRAINT "wallets_user_id_fkey"
  FOREIGN KEY ("user_id")
  REFERENCES "users"("id")
  ON DELETE CASCADE
  ON UPDATE CASCADE;

ALTER TABLE "payments"
  ADD CONSTRAINT "payments_payer_id_fkey"
  FOREIGN KEY ("payer_id")
  REFERENCES "users"("id")
  ON DELETE RESTRICT
  ON UPDATE CASCADE;

ALTER TABLE "payments"
  ADD CONSTRAINT "payments_wallet_id_fkey"
  FOREIGN KEY ("wallet_id")
  REFERENCES "wallets"("id")
  ON DELETE RESTRICT
  ON UPDATE CASCADE;

ALTER TABLE "payments"
  ADD CONSTRAINT "payments_order_id_fkey"
  FOREIGN KEY ("order_id")
  REFERENCES "orders"("id")
  ON DELETE RESTRICT
  ON UPDATE CASCADE;

ALTER TABLE "payments"
  ADD CONSTRAINT "payments_rental_order_id_fkey"
  FOREIGN KEY ("rental_order_id")
  REFERENCES "rental_orders"("id")
  ON DELETE RESTRICT
  ON UPDATE CASCADE;

ALTER TABLE "wallet_transactions"
  ADD CONSTRAINT "wallet_transactions_wallet_id_fkey"
  FOREIGN KEY ("wallet_id")
  REFERENCES "wallets"("id")
  ON DELETE CASCADE
  ON UPDATE CASCADE;

ALTER TABLE "wallet_transactions"
  ADD CONSTRAINT "wallet_transactions_user_id_fkey"
  FOREIGN KEY ("user_id")
  REFERENCES "users"("id")
  ON DELETE RESTRICT
  ON UPDATE CASCADE;

ALTER TABLE "wallet_transactions"
  ADD CONSTRAINT "wallet_transactions_payment_id_fkey"
  FOREIGN KEY ("payment_id")
  REFERENCES "payments"("id")
  ON DELETE SET NULL
  ON UPDATE CASCADE;
