const { z } = require('zod');
const { nonnegativeMoneySchema } = require('../../utils/money');

const { AVAILABILITY_STATUSES } = require('../../constants/assets');
const { operatingHoursSchema } = require('./operating-hours');

const availabilityStatusValues = Object.values(AVAILABILITY_STATUSES);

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

const availabilityDateFields = {
  startAt: z.coerce.date(),
  endAt: z.coerce.date()
};

const createAvailabilitySchema = z
  .object({
    ...availabilityDateFields,
    operatingHours: operatingHoursSchema.nullable().optional(),
    status: z.enum([AVAILABILITY_STATUSES.AVAILABLE, AVAILABILITY_STATUSES.BLOCKED]).optional(),
    priceAmount: nonnegativeMoneySchema.optional(),
    currency: z.string().trim().length(3).transform(normalizeCurrency).optional(),
    notes: z.string().trim().min(2).max(1000).optional()
  })
  .superRefine(validateDateRange);

const updateAvailabilitySchema = z
  .object({
    startAt: z.coerce.date().optional(),
    operatingHours: operatingHoursSchema.nullable().optional(),
    endAt: z.coerce.date().optional(),
    status: z.enum([AVAILABILITY_STATUSES.AVAILABLE, AVAILABILITY_STATUSES.BLOCKED]).optional(),
    priceAmount: nonnegativeMoneySchema.optional(),
    currency: z.string().trim().length(3).transform(normalizeCurrency).optional(),
    notes: z.string().trim().min(2).max(1000).nullable().optional()
  })
  .refine((value) => Object.keys(value).length > 0, {
    message: 'At least one field is required'
  })
  .superRefine(validateDateRange);

const listAvailabilityQuerySchema = z.object({
  view: z.literal('calendar').optional(),
  status: z.enum(availabilityStatusValues).optional(),
  startFrom: z.coerce.date().optional(),
  startTo: z.coerce.date().optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20)
});

const assetAvailabilityParamsSchema = z.object({
  assetId: z.string().uuid()
});

const availabilityIdParamsSchema = z.object({
  assetId: z.string().uuid(),
  availabilityId: z.string().uuid()
});

module.exports = {
  assetAvailabilityParamsSchema,
  availabilityIdParamsSchema,
  createAvailabilitySchema,
  listAvailabilityQuerySchema,
  updateAvailabilitySchema
};
