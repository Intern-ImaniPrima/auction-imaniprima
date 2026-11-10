BEGIN;

-- Never guess the target of historical payments. Invalid rows require an explicit review.
LOCK TABLE "payments" IN SHARE ROW EXCLUSIVE MODE;
DO $$
DECLARE invalid_count bigint;
BEGIN
  SELECT COUNT(*) INTO invalid_count FROM "payments"
  WHERE NOT (
    ("target_type" = 'AUCTION_ORDER' AND "order_id" IS NOT NULL AND "rental_order_id" IS NULL)
    OR
    ("target_type" = 'RENTAL_ORDER' AND "rental_order_id" IS NOT NULL AND "order_id" IS NULL)
  );
  IF invalid_count > 0 THEN
    RAISE EXCEPTION 'Payment target integrity preflight failed: % invalid row(s). Review before retrying; no records changed.', invalid_count;
  END IF;
END $$;

ALTER TABLE "payments"
ADD CONSTRAINT "payments_target_consistency_check" CHECK (
  ("target_type" = 'AUCTION_ORDER' AND "order_id" IS NOT NULL AND "rental_order_id" IS NULL)
  OR
  ("target_type" = 'RENTAL_ORDER' AND "rental_order_id" IS NOT NULL AND "order_id" IS NULL)
);

COMMIT;
