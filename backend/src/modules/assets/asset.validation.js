const { z } = require('zod');

const { ASSET_STATUSES, ASSET_TYPES } = require('../../constants/assets');

const assetTypeValues = Object.values(ASSET_TYPES);
const assetStatusValues = Object.values(ASSET_STATUSES);

const createAssetSchema = z.object({
  name: z.string().trim().min(2).max(160),
  description: z.string().trim().min(2).max(1000).optional(),
  assetType: z.enum(assetTypeValues),
  baseLocation: z.string().trim().min(2).max(180),
  serviceArea: z.string().trim().min(2).max(300).optional(),
  capacityValue: z.coerce.number().positive().max(9999999999.99).optional(),
  capacityUnit: z.string().trim().min(1).max(30).optional(),
  metadata: z.record(z.string(), z.unknown()).optional()
});

const updateAssetSchema = createAssetSchema
  .partial()
  .extend({
    status: z.enum([ASSET_STATUSES.DRAFT, ASSET_STATUSES.ACTIVE, ASSET_STATUSES.INACTIVE]).optional()
  })
  .refine((value) => Object.keys(value).length > 0, {
    message: 'At least one field is required'
  });

const listAssetQuerySchema = z.object({
  assetType: z.enum(assetTypeValues).optional(),
  status: z.enum(assetStatusValues).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20)
});

const assetIdParamsSchema = z.object({
  id: z.string().uuid()
});

module.exports = {
  assetIdParamsSchema,
  createAssetSchema,
  listAssetQuerySchema,
  updateAssetSchema
};
