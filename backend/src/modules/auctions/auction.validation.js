const { z } = require('zod');
const { allocationPreviewSchema } = require('./reverse-allocation');
const { positiveMoneySchema, nonnegativeMoneySchema } = require('../../utils/money');

const { AUCTION_STATUSES, AUCTION_TYPES } = require('../../constants/auctions');

const auctionTypeValues = Object.values(AUCTION_TYPES);
const auctionStatusValues = Object.values(AUCTION_STATUSES);

function normalizeCurrency(value) {
  return value.trim().toUpperCase();
}

function validateDateRange(value, ctx) {
  if (value.startAt && value.endAt && value.endAt <= value.startAt) {
    ctx.addIssue({
      code: 'custom',
      path: ['endAt'],
      message: 'End time must be after start time'
    });
  }
}

function parseBooleanValue(value) {
  if (value === undefined || typeof value === 'boolean') {
    return value;
  }

  if (value === 'true') {
    return true;
  }

  if (value === 'false') {
    return false;
  }

  return value;
}

function parseAttributeFilters(value) {
  if (value === undefined || Array.isArray(value)) {
    return value;
  }

  if (typeof value !== 'string') {
    return value;
  }

  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}

const requestedAttributeFilterSchema = z
  .object({
    categoryAttributeId: z.string().uuid(),
    value: z.unknown().optional(),
    text: z.string().trim().min(1).max(500).optional(),
    number: z.coerce.number().optional(),
    min: z.coerce.number().optional(),
    max: z.coerce.number().optional(),
    boolean: z.preprocess(parseBooleanValue, z.boolean().optional())
  })
  .refine(
    (filter) =>
      filter.value !== undefined ||
      filter.text !== undefined ||
      filter.number !== undefined ||
      filter.min !== undefined ||
      filter.max !== undefined ||
      filter.boolean !== undefined,
    {
      message: 'At least one requested attribute filter value is required'
    }
  );

const createAuctionSchema = z
  .object({
    availabilityId: z.string().uuid().optional(),
    serviceRequestId: z.string().uuid().optional(),
    title: z.string().trim().min(3).max(180),
    description: z.string().trim().min(2).max(1000).optional(),
    auctionType: z.enum(auctionTypeValues),
    startAt: z.coerce.date(),
    endAt: z.coerce.date(),
    startingPrice: positiveMoneySchema,
    reservePrice: nonnegativeMoneySchema.optional(),
    bidStepAmount: positiveMoneySchema.optional(),
    currency: z.string().trim().length(3).transform(normalizeCurrency).optional()
  })
  .superRefine((value, ctx) => {
    validateDateRange(value, ctx);

    if (value.auctionType === AUCTION_TYPES.FORWARD) {
      if (!value.availabilityId) {
        ctx.addIssue({
          code: 'custom',
          path: ['availabilityId'],
          message: 'Availability is required for forward auction'
        });
      }

      if (value.serviceRequestId) {
        ctx.addIssue({
          code: 'custom',
          path: ['serviceRequestId'],
          message: 'Service request is only allowed for reverse auction'
        });
      }
    }

    if (value.auctionType === AUCTION_TYPES.REVERSE) {
      if (!value.serviceRequestId) {
        ctx.addIssue({
          code: 'custom',
          path: ['serviceRequestId'],
          message: 'Service request is required for reverse auction'
        });
      }

      if (value.availabilityId) {
        ctx.addIssue({
          code: 'custom',
          path: ['availabilityId'],
          message: 'Availability is only allowed for forward auction'
        });
      }
    }
  });

const updateAuctionSchema = z
  .object({
    title: z.string().trim().min(3).max(180).optional(),
    description: z.string().trim().min(2).max(1000).nullable().optional(),
    startAt: z.coerce.date().optional(),
    endAt: z.coerce.date().optional(),
    startingPrice: positiveMoneySchema.optional(),
    reservePrice: nonnegativeMoneySchema.nullable().optional(),
    bidStepAmount: positiveMoneySchema.nullable().optional(),
    currency: z.string().trim().length(3).transform(normalizeCurrency).optional()
  })
  .refine((value) => Object.keys(value).length > 0, {
    message: 'At least one field is required'
  })
  .superRefine(validateDateRange);

const listAuctionQuerySchema = z.object({
  status: z.enum(auctionStatusValues).optional(),
  auctionType: z.enum(auctionTypeValues).optional(),
  serviceRequestCategoryId: z.string().uuid().optional(),
  requestedAttributeFilters: z.preprocess(
    parseAttributeFilters,
    z.array(requestedAttributeFilterSchema).max(20).optional()
  ),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20)
});

const listSellerOpportunityQuerySchema = z.object({
  q: z.string().trim().min(1).max(120).optional(),
  filter: z.enum(['ALL', 'MATCHED', 'URGENT']).default('ALL'),
  categoryId: z.string().uuid().optional(),
  sort: z.enum(['DEADLINE_ASC', 'BUDGET_DESC', 'NEWEST']).default('DEADLINE_ASC'),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(24).default(6)
});

const auctionIdParamsSchema = z.object({
  id: z.string().uuid()
});

const selectAuctionWinnerSchema = z.object({
  bidId: z.string().uuid()
});

module.exports = {
  allocationPreviewSchema,
  auctionIdParamsSchema,
  createAuctionSchema,
  listAuctionQuerySchema,
  listSellerOpportunityQuerySchema,
  selectAuctionWinnerSchema,
  updateAuctionSchema
};
