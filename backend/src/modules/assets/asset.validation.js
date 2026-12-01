const { z } = require('zod');
const { nonnegativeMoneySchema, positiveMoneySchema } = require('../../utils/money');
const { quantitySchema } = require('../../utils/rental-quantity');
const { bufferMinutesSchema } = require('../availabilities/booking-buffer');
const { addressSchema } = require('../regions/region.service');
const { locationFields } = require('./listing-location');
const { trackingModeSchema } = require('../tracking/tracking-policy');

const { ASSET_REVIEW_DECISIONS, ASSET_STATUSES, ASSET_TYPES } = require('../../constants/assets');

const assetTypeValues = Object.values(ASSET_TYPES);
const assetStatusValues = Object.values(ASSET_STATUSES);
const assetReviewDecisionValues = Object.values(ASSET_REVIEW_DECISIONS);

const listingAttributeValueSchema = z.object({
  categoryAttributeId: z.string().uuid(),
  value: z.unknown()
});

const { attributeFiltersSchema } = require('../../utils/attribute-filter-schema');

const assetFieldsSchema = z.object({
  name: z.string().trim().min(2).max(160),
  description: z.string().trim().min(2).max(1000).nullable().optional(),
  categoryId: z.string().uuid().optional(),
  assetType: z.enum(assetTypeValues),
  baseLocation: z.string().trim().min(2).max(180),
  address: addressSchema.optional(),
  ...locationFields,
  trackingMode: trackingModeSchema.optional(),
  defaultPriceAmount: positiveMoneySchema.optional(),
  // Simulated deposit per unit, returned in full when the rental completes; 0 removes it.
  depositAmount: nonnegativeMoneySchema.optional(),
  totalQuantity: quantitySchema.optional(),
  bufferBeforeMinutes: bufferMinutesSchema.optional(),
  bufferAfterMinutes: bufferMinutesSchema.optional(),
  serviceArea: z.string().trim().min(2).max(300).nullable().optional(),
  capacityValue: z.coerce.number().positive().max(9999999999.99).optional(),
  capacityUnit: z.string().trim().min(1).max(30).optional(),
  terms: z.array(z.string().trim().min(2).max(300)).max(10).optional(),
  metadata: z
    .record(z.string(), z.unknown())
    .refine((value) => !('rentalPricing' in value) && !('address' in value) && !('tracking' in value), {
      message: 'Use the address and defaultPriceAmount fields'
    })
    .optional(),
  attributeValues: z.array(listingAttributeValueSchema).optional()
});

const createAssetSchema = assetFieldsSchema
  .extend({
    purpose: z.enum(['LISTING', 'INVENTORY']).optional()
  })
  .refine((value) => value.purpose !== 'INVENTORY' || Boolean(value.categoryId), {
    path: ['categoryId'],
    message: 'Internal inventory requires an active category'
  });

const updateAssetSchema = assetFieldsSchema.partial().refine((value) => Object.keys(value).length > 0, {
  message: 'At least one field is required'
});

const reviewAssetSchema = z
  .object({
    decision: z.enum(assetReviewDecisionValues),
    reviewNote: z.string().trim().min(2).max(1000).optional()
  })
  .superRefine((value, ctx) => {
    if (value.decision === ASSET_REVIEW_DECISIONS.REJECT && !value.reviewNote) {
      ctx.addIssue({
        code: 'custom',
        path: ['reviewNote'],
        message: 'Review note is required when rejecting a listing'
      });
    }
  });

const listAssetQuerySchema = z.object({
  q: z.string().trim().max(180).optional(),
  assetType: z.enum(assetTypeValues).optional(),
  categoryId: z.string().uuid().optional(),
  attributeFilters: attributeFiltersSchema('At least one attribute filter value is required'),
  status: z.enum(assetStatusValues).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20)
});

const assetIdParamsSchema = z.object({
  id: z.string().uuid()
});

const assetMediaParamsSchema = z.object({
  id: z.string().uuid(),
  mediaId: z.string().uuid()
});

const reorderAssetMediaSchema = z
  .object({
    mediaIds: z.array(z.string().uuid()).min(1).max(20)
  })
  .superRefine((value, ctx) => {
    if (new Set(value.mediaIds).size !== value.mediaIds.length) {
      ctx.addIssue({
        code: 'custom',
        path: ['mediaIds'],
        message: 'Media IDs must be unique'
      });
    }
  });

module.exports = {
  assetIdParamsSchema,
  assetMediaParamsSchema,
  createAssetSchema,
  listingAttributeValueSchema,
  listAssetQuerySchema,
  reorderAssetMediaSchema,
  reviewAssetSchema,
  updateAssetSchema
};
