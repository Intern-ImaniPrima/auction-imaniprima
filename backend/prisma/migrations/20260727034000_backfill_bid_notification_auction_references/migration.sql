UPDATE "notifications" AS notification
SET
  "reference_type" = 'AUCTION',
  "reference_id" = bid."auction_id"
FROM "bids" AS bid
WHERE notification."type" IN ('BID_SUBMITTED', 'BID_WITHDRAWN')
  AND notification."reference_type" = 'BID'
  AND notification."reference_id" = bid."id";
