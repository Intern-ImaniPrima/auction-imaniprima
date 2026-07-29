UPDATE "notifications" AS notification
SET "reference_id" = "orders"."id"
FROM "orders"
WHERE notification."type" = 'AUCTION_WINNER_SELECTED'
  AND notification."reference_type" IN ('FORWARD_AUCTION', 'REVERSE_AUCTION')
  AND notification."reference_id" = "orders"."auction_id";
