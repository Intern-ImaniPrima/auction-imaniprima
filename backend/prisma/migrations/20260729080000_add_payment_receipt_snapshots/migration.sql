ALTER TABLE "payments"
ADD COLUMN "receipt_number" VARCHAR(40),
ADD COLUMN "receipt_snapshot" JSONB;

WITH "receipt_source" AS (
  SELECT
    payment.id,
    payment.payer_id,
    payment.target_type,
    payment.order_id,
    payment.rental_order_id,
    payment.amount,
    payment.currency,
    payment.status,
    payment.simulation_mode,
    payment.paid_at,
    payment.marked_paid_note,
    COALESCE(payment.paid_at, payment.created_at) AS issued_at,
    CONCAT(
      'SIM-',
      TO_CHAR(COALESCE(payment.paid_at, payment.created_at), 'YYYYMMDD'),
      '-',
      UPPER(LEFT(REPLACE(payment.id::text, '-', ''), 12))
    ) AS receipt_number,
    COALESCE(auction_order.vendor_id, rental_order.vendor_id) AS seller_id,
    COALESCE(auction_order.status::text, rental_order.status::text) AS transaction_status,
    COALESCE(auction_order.created_at, rental_order.created_at) AS transaction_created_at,
    COALESCE(auction_order.notes, rental_order.notes) AS transaction_notes,
    COALESCE(auction_order.specification_snapshot, rental_order.specification_snapshot) AS specification_snapshot,
    auction_order.order_type,
    buyer.name AS buyer_name,
    buyer.email AS buyer_email,
    seller.name AS seller_name,
    seller.email AS seller_email
  FROM "payments" AS payment
  LEFT JOIN "orders" AS auction_order
    ON auction_order.id = payment.order_id
  LEFT JOIN "rental_orders" AS rental_order
    ON rental_order.id = payment.rental_order_id
  JOIN "users" AS buyer
    ON buyer.id = payment.payer_id
  JOIN "users" AS seller
    ON seller.id = COALESCE(auction_order.vendor_id, rental_order.vendor_id)
  WHERE payment.status = 'SUCCEEDED'
),
"receipt_payload" AS (
  SELECT
    source.id,
    source.receipt_number,
    jsonb_build_object(
      'version', 1,
      'receiptNumber', source.receipt_number,
      'issuedAt', source.issued_at,
      'issuer', jsonb_build_object(
        'name', 'Imani Prima Marketplace',
        'documentType', 'SIMULATED_PAYMENT_RECEIPT'
      ),
      'payment', jsonb_build_object(
        'id', source.id,
        'status', source.status,
        'simulationMode', source.simulation_mode,
        'amount', source.amount,
        'currency', source.currency,
        'paidAt', source.paid_at,
        'markedPaidNote', source.marked_paid_note
      ),
      'transaction', jsonb_build_object(
        'targetType', source.target_type,
        'targetId', COALESCE(source.order_id, source.rental_order_id),
        'orderType',
          CASE
            WHEN source.target_type = 'RENTAL_ORDER' THEN 'DIRECT_RENTAL'
            ELSE source.order_type::text
          END,
        'title',
          COALESCE(
            source.specification_snapshot #>> '{request,title}',
            source.specification_snapshot #>> '{listing,name}',
            CASE
              WHEN source.target_type = 'RENTAL_ORDER' THEN 'Rental order'
              ELSE 'Auction order'
            END
          ),
        'status', source.transaction_status,
        'createdAt', source.transaction_created_at,
        'notes', source.transaction_notes,
        'specificationSnapshot', source.specification_snapshot
      ),
      'parties', jsonb_build_object(
        'buyer', jsonb_build_object(
          'id', source.payer_id,
          'name', source.buyer_name,
          'email', source.buyer_email
        ),
        'seller', jsonb_build_object(
          'id', source.seller_id,
          'name', source.seller_name,
          'email', source.seller_email
        )
      ),
      'disclaimer',
        'Bukti ini berasal dari pembayaran simulasi dan tidak menunjukkan perpindahan uang nyata.'
    ) AS receipt_snapshot
  FROM "receipt_source" AS source
)
UPDATE "payments" AS payment
SET
  "receipt_number" = payload.receipt_number,
  "receipt_snapshot" = payload.receipt_snapshot
FROM "receipt_payload" AS payload
WHERE payment.id = payload.id;

CREATE UNIQUE INDEX "payments_receipt_number_key"
ON "payments"("receipt_number");

ALTER TABLE "payments"
ADD CONSTRAINT "payments_receipt_fields_consistency_check"
CHECK (
  ("receipt_number" IS NULL AND "receipt_snapshot" IS NULL)
  OR
  ("receipt_number" IS NOT NULL AND "receipt_snapshot" IS NOT NULL)
);

ALTER TABLE "payments"
ADD CONSTRAINT "payments_succeeded_receipt_check"
CHECK (
  "status" <> 'SUCCEEDED'
  OR ("receipt_number" IS NOT NULL AND "receipt_snapshot" IS NOT NULL)
);

CREATE FUNCTION "prevent_payment_receipt_mutation"()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF OLD.receipt_snapshot IS NOT NULL
    AND (
      NEW.receipt_number IS DISTINCT FROM OLD.receipt_number
      OR NEW.receipt_snapshot IS DISTINCT FROM OLD.receipt_snapshot
    )
  THEN
    RAISE EXCEPTION 'payment receipt is immutable once created'
      USING ERRCODE = 'check_violation';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER "payments_immutable_receipt"
BEFORE UPDATE OF "receipt_number", "receipt_snapshot" ON "payments"
FOR EACH ROW
EXECUTE FUNCTION "prevent_payment_receipt_mutation"();
