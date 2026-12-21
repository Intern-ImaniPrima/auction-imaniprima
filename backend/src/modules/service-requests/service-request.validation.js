const { z } = require('zod');
const { positiveMoneySchema } = require('../../utils/money');
const { quantitySchema } = require('../../utils/rental-quantity');
const { quantityPeriodsSchema } = require('../../utils/quantity-periods');
const { addressSchema } = require('../regions/region.service');

const { ASSET_TYPES } = require('../../constants/assets');
const { SERVICE_REQUEST_STATUSES } = require('../../constants/service-requests');

const requestTypeValues = Object.values(ASSET_TYPES);
const serviceRequestStatusValues = Object.values(SERVICE_REQUEST_STATUSES);
const createStatusValues = [SERVICE_REQUEST_STATUSES.DRAFT, SERVICE_REQUEST_STATUSES.OPEN];

function normalizeCurrency(value) {
  return value.trim().toUpperCase();
}

function validateDateRange(value, ctx) {
  if (value.maxQuantity != null && value.maxQuantity < (value.quantity ?? 1)) {
    ctx.addIssue({
      code: 'custom',
      path: ['maxQuantity'],
      message: 'Jumlah maksimum tidak boleh kurang dari jumlah minimum.'
    });
  }
  if (value.startAt && value.endAt && value.endAt <= value.startAt) {
    ctx.addIssue({
      code: 'custom',
      path: ['endAt'],
      message: 'End time must be after start time'
    });
  }
}

const requestedAttributeValueSchema = z.object({
  categoryAttributeId: z.string().uuid(),
  value: z.union([z.string(), z.number(), z.boolean(), z.record(z.string(), z.unknown())])
});
const referenceImagesSchema = z
  .array(
    z
      .object({
        url: z.string().regex(/^\/images\/curated\/[a-z0-9-]+\.(jpg|webp)$/),
        alt: z.string().trim().min(1).max(240)
      })
      .strict()
  )
  .max(8)
  .refine((images) => new Set(images.map((image) => image.url)).size === images.length, {
    message: 'Reference images must be unique'
  });
const metadataSchema = z
  .record(z.string(), z.unknown())
  .refine((value) => !('address' in value) && !('destinationAddress' in value), {
    message: 'Use the address or destinationAddress field'
  })
  .superRefine((value, ctx) => {
    if (value.referenceImages === undefined) return;
    const result = referenceImagesSchema.safeParse(value.referenceImages);
    if (!result.success) {
      for (const issue of result.error.issues) {
        ctx.addIssue({ ...issue, path: ['referenceImages', ...issue.path] });
      }
    }
  });

const createServiceRequestSchema = z
  .object({
    categoryId: z.string().uuid().optional(),
    requestType: z.enum(requestTypeValues),
    title: z.string().trim().min(3).max(180),
    description: z.string().trim().min(2).max(1000).optional(),
    originLocation: z.string().trim().min(2).max(180).optional(),
    address: addressSchema.optional(),
    destinationAddress: addressSchema.optional(),
    destinationLocation: z.string().trim().min(2).max(180).optional(),
    startAt: z.coerce.date(),
    endAt: z.coerce.date(),
    maxBudget: positiveMoneySchema.optional(),
    quantity: quantitySchema.optional(),
    quantityPeriods: quantityPeriodsSchema.optional(),
    fulfillmentMode: z.enum(['SINGLE_SELLER', 'MULTI_SELLER']).optional(),
    requireMatchingSpecs: z.boolean().optional(),
    maxQuantity: quantitySchema.nullable().optional(),
    currency: z.string().trim().length(3).transform(normalizeCurrency).optional(),
    status: z.enum(createStatusValues).default(SERVICE_REQUEST_STATUSES.DRAFT),
    metadata: metadataSchema.optional(),
    requestedAttributeValues: z.array(requestedAttributeValueSchema).max(80).optional()
  })
  .superRefine(validateDateRange);

const updateServiceRequestSchema = z
  .object({
    categoryId: z.string().uuid().nullable().optional(),
    requestType: z.enum(requestTypeValues).optional(),
    title: z.string().trim().min(3).max(180).optional(),
    description: z.string().trim().min(2).max(1000).nullable().optional(),
    originLocation: z.string().trim().min(2).max(180).nullable().optional(),
    address: addressSchema.optional(),
    destinationAddress: addressSchema.nullable().optional(),
    destinationLocation: z.string().trim().min(2).max(180).nullable().optional(),
    startAt: z.coerce.date().optional(),
    endAt: z.coerce.date().optional(),
    maxBudget: positiveMoneySchema.nullable().optional(),
    quantity: quantitySchema.optional(),
    quantityPeriods: quantityPeriodsSchema.nullable().optional(),
    fulfillmentMode: z.enum(['SINGLE_SELLER', 'MULTI_SELLER']).optional(),
    requireMatchingSpecs: z.boolean().optional(),
    maxQuantity: quantitySchema.nullable().optional(),
    currency: z.string().trim().length(3).transform(normalizeCurrency).optional(),
    metadata: metadataSchema.nullable().optional(),
    requestedAttributeValues: z.array(requestedAttributeValueSchema).max(80).optional()
  })
  .refine((value) => Object.keys(value).length > 0, {
    message: 'At least one field is required'
  })
  .superRefine(validateDateRange);

const listServiceRequestQuerySchema = z.object({
  status: z.enum(serviceRequestStatusValues).optional(),
  requestType: z.enum(requestTypeValues).optional(),
  categoryId: z.string().uuid().optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20)
});

const listBuyerRequestWorkspaceQuerySchema = z.object({
  q: z.string().trim().min(1).max(120).optional(),
  statusGroup: z
    .enum(['ALL', 'ACTIVE', 'HISTORY', 'BIDDING', 'SELECTED', ...serviceRequestStatusValues])
    .default('ALL'),
  categoryId: z.string().uuid().optional(),
  sort: z.enum(['UPDATED_DESC', 'SERVICE_ASC', 'BUDGET_DESC']).default('UPDATED_DESC'),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(24).default(6)
});

const serviceRequestIdParamsSchema = z.object({
  id: z.string().uuid()
});

module.exports = {
  createServiceRequestSchema,
  listBuyerRequestWorkspaceQuerySchema,
  listServiceRequestQuerySchema,
  serviceRequestIdParamsSchema,
  updateServiceRequestSchema
};
