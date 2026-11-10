-- Explicit product decision: unknown legacy Reverse supply is not published on release.
-- Do not infer provenance from cancelled/completed orders or alter financial history.
DO $$ BEGIN
WITH marked AS (
  UPDATE asset_availabilities AS availability
  SET supply_snapshot = '[]'::jsonb
  WHERE availability.status = 'RESERVED'
    AND NOT availability.pooled_reservation
    AND availability.supply_snapshot IS NULL
    AND EXISTS (
      SELECT 1 FROM orders AS held_order
      WHERE held_order.availability_id = availability.id
        AND held_order.order_type = 'REVERSE_AUCTION'
        AND held_order.status IN ('PENDING_PAYMENT', 'CONFIRMED')
        AND held_order.booking_start_at = availability.start_at
        AND held_order.booking_end_at = availability.end_at
    )
  RETURNING availability.id
)
INSERT INTO audit_logs (id, actor_role, action, entity_type, entity_id, metadata)
SELECT gen_random_uuid(), 'SYSTEM', 'LEGACY_REVERSE_SUPPLY_CONSERVATIVE_RELEASE',
       'AssetAvailability', id::text,
       '{"reason":"unknown_legacy_supply","policy":"seller_reopens_explicitly","financialHistoryChanged":false}'::jsonb
FROM marked;

COMMENT ON COLUMN asset_availabilities.supply_snapshot IS
  'Consumed public supply fragments. Empty array also covers legacy Reverse holds with unknown provenance: Seller reopens explicitly. NULL uses normal public-supply release.';
END $$;
