const { z } = require('zod');

const { BID_STATUSES } = require('../../constants/bids');

const bidStatusValues = Object.values(BID_STATUSES);

function normalizeCurrency(value) {
  return value.trim().toUpperCase();
}

const createBidSchema = z.object({
  auctionId: z.string().uuid(),
  assetId: z.string().uuid().optional(),
  amount: z.coerce.number().positive().max(999999999999.99),
  currency: z.string().trim().length(3).transform(normalizeCurrency).optional(),
  notes: z.string().trim().min(2).max(1000).optional()
});

const listBidQuerySchema = z.object({
  auctionId: z.string().uuid().optional(),
  status: z.enum(bidStatusValues).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20)
});

const listMyBidQuerySchema = z.object({
  auctionId: z.string().uuid().optional(),
  status: z.enum(bidStatusValues).optional(),
  q: z.string().trim().max(100).optional(),
  sort: z.enum(['NEWEST', 'OLDEST', 'AMOUNT_ASC', 'AMOUNT_DESC']).default('NEWEST'),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20)
});

const bidIdParamsSchema = z.object({
  id: z.string().uuid()
});

module.exports = {
  bidIdParamsSchema,
  createBidSchema,
  listBidQuerySchema,
  listMyBidQuerySchema
};
