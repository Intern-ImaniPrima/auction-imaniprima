const { z } = require('zod');

const { ASSET_TYPES } = require('../../constants/assets');
const { RENTAL_ORDER_STATUSES } = require('../../constants/rentals');
const { listAssetQuerySchema } = require('../assets/asset.validation');

const assetTypeValues = Object.values(ASSET_TYPES);
const rentalStatusValues = Object.values(RENTAL_ORDER_STATUSES);

const createRentalSchema = z
  .object({
    availabilityId: z.string().uuid(),
    startAt: z.coerce.date().optional(),
    endAt: z.coerce.date().optional(),
    notes: z.string().trim().min(2).max(1000).optional()
  })
  .superRefine((value, context) => {
    if ((value.startAt && !value.endAt) || (!value.startAt && value.endAt)) {
      context.addIssue({
        code: 'custom',
        path: value.startAt ? ['endAt'] : ['startAt'],
        message: 'startAt and endAt must be provided together'
      });
      return;
    }

    if (value.startAt && value.endAt && value.endAt <= value.startAt) {
      context.addIssue({
        code: 'custom',
        path: ['endAt'],
        message: 'endAt must be after startAt'
      });
    }
  });

const listRentalQuerySchema = z.object({
  status: z.enum(rentalStatusValues).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20)
});

const adminListRentalQuerySchema = listRentalQuerySchema.extend({
  search: z.string().trim().min(2).max(120).optional()
});

const listAvailableSlotQuerySchema = z
  .object({
    assetType: z.enum(assetTypeValues).optional(),
    location: z.string().trim().min(2).max(120).optional(),
    startFrom: z.coerce.date().optional(),
    startTo: z.coerce.date().optional(),
    minPrice: z.coerce.number().nonnegative().max(999999999999.99).optional(),
    maxPrice: z.coerce.number().nonnegative().max(999999999999.99).optional(),
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(20)
  })
  .refine((value) => !value.startFrom || !value.startTo || value.startTo >= value.startFrom, {
    path: ['startTo'],
    message: 'startTo must be after startFrom'
  })
  .refine(
    (value) =>
      value.minPrice === undefined || value.maxPrice === undefined || value.maxPrice >= value.minPrice,
    {
      path: ['maxPrice'],
      message: 'maxPrice must be greater than or equal to minPrice'
    }
  );

const listRentalCatalogQuerySchema = listAssetQuerySchema
  .pick({
    categoryId: true,
    attributeFilters: true
  })
  .extend({
    q: z.string().trim().min(1).max(120).optional(),
    startFrom: z.coerce.date().optional(),
    startTo: z.coerce.date().optional(),
    minPrice: z.coerce.number().nonnegative().max(999999999999.99).optional(),
    maxPrice: z.coerce.number().nonnegative().max(999999999999.99).optional(),
    sort: z.enum(['SOONEST', 'PRICE_ASC', 'PRICE_DESC']).default('SOONEST'),
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(24).default(6)
  })
  .refine((value) => !value.startFrom || !value.startTo || value.startTo >= value.startFrom, {
    path: ['startTo'],
    message: 'startTo must be after startFrom'
  })
  .refine(
    (value) =>
      value.minPrice === undefined || value.maxPrice === undefined || value.maxPrice >= value.minPrice,
    {
      path: ['maxPrice'],
      message: 'maxPrice must be greater than or equal to minPrice'
    }
  );

const rentalIdParamsSchema = z.object({
  id: z.string().uuid()
});

const cancelRentalSchema = z
  .object({
    reason: z.string().trim().min(10).max(500).optional()
  })
  .default({});

const completeRentalSchema = z.object({
  completionNote: z.string().trim().min(10).max(1000)
});

const acknowledgeRentalSchema = z
  .object({
    note: z.string().trim().max(500).optional()
  })
  .strict();

module.exports = {
  acknowledgeRentalSchema,
  adminListRentalQuerySchema,
  cancelRentalSchema,
  completeRentalSchema,
  createRentalSchema,
  listAvailableSlotQuerySchema,
  listRentalCatalogQuerySchema,
  listRentalQuerySchema,
  rentalIdParamsSchema
};
