const { z } = require('zod');
const { positiveMoneySchema } = require('../../utils/money');
const { quantitySchema } = require('../../utils/rental-quantity');
const { quantityPeriodsSchema } = require('../../utils/quantity-periods');

const { BID_STATUSES } = require('../../constants/bids');

const bidStatusValues = Object.values(BID_STATUSES);

function normalizeCurrency(value) {
  return value.trim().toUpperCase();
}

const createBidSchema = z
  .object({
    auctionId: z.string().uuid(),
    assetId: z.string().uuid().optional(),
    amount: positiveMoneySchema.optional(),
    priceBasis: z.enum(['FIXED_PACKAGE', 'PER_UNIT']).optional(),
    unitOfferAmount: z.union([z.number(), z.string()]).pipe(positiveMoneySchema).optional(),
    quantityPeriods: quantityPeriodsSchema.optional(),
    quantity: quantitySchema.optional(),
    currency: z.string().trim().length(3).transform(normalizeCurrency).optional(),
    notes: z.string().trim().max(1000).optional(),
    offeredStartAt: z.coerce.date().optional(),
    offeredEndAt: z.coerce.date().optional()
  })
  .superRefine((value, ctx) => {
    if ((value.priceBasis ?? 'FIXED_PACKAGE') === 'PER_UNIT') {
      if (value.unitOfferAmount === undefined || value.amount !== undefined) {
        ctx.addIssue({
          code: 'custom',
          path: ['unitOfferAmount'],
          message: 'Isi harga satu unit untuk seluruh jadwal, tanpa amount.'
        });
      }
    } else if (value.amount === undefined || value.unitOfferAmount !== undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['amount'],
        message: 'Isi total paket pada amount, tanpa unitOfferAmount.'
      });
    }
    if (Boolean(value.offeredStartAt) !== Boolean(value.offeredEndAt)) {
      ctx.addIssue({ code: 'custom', path: ['offeredEndAt'], message: 'Provide both proposed dates' });
    } else if (value.offeredStartAt && value.offeredEndAt <= value.offeredStartAt) {
      ctx.addIssue({ code: 'custom', path: ['offeredEndAt'], message: 'End must be after start' });
    }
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
