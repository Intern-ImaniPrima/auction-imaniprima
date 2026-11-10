-- Simulated deposit: charged with the rent, returned in full when the rental completes.
ALTER TABLE "rental_orders"
  ADD COLUMN "deposit_amount" DECIMAL(14,2) NOT NULL DEFAULT 0,
  ADD COLUMN "deposit_refunded_at" TIMESTAMP(3),
  ADD CONSTRAINT "rental_orders_deposit_amount_nonnegative" CHECK ("deposit_amount" >= 0);
