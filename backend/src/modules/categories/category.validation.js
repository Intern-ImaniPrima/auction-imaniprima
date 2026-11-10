const { z } = require('zod');

const { BILLABLE_DURATION_UNITS } = require('../../constants/duration-units');
const { CATEGORY_STATUSES } = require('../../constants/marketplace');

const categoryStatusValues = Object.values(CATEGORY_STATUSES);
const jsonObjectSchema = z.record(z.string(), z.unknown());

function parseBooleanQuery(value) {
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

function normalizeSlug(value) {
  return value.trim().toLowerCase();
}

const createCategorySchema = z.object({
  name: z.string().trim().min(2).max(120),
  slug: z
    .string()
    .trim()
    .min(2)
    .max(140)
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Slug must use lowercase letters, numbers, and hyphens')
    .transform(normalizeSlug)
    .optional(),
  description: z.string().trim().min(2).max(1000).nullable().optional(),
  durationUnit: z.enum(BILLABLE_DURATION_UNITS).default('day'),
  trackingEnabled: z.boolean().optional()
});

// Zod 4 keeps a field's default through .partial(), so the unit is redeclared without one: an
// update that leaves out durationUnit must not turn an hourly category into a daily one.
const updateCategorySchema = createCategorySchema
  .partial()
  .extend({
    durationUnit: z.enum(BILLABLE_DURATION_UNITS).optional(),
    status: z.enum(categoryStatusValues).optional()
  })
  .refine((value) => Object.keys(value).length > 0, {
    message: 'At least one field is required'
  });

const listCategoryQuerySchema = z.object({
  status: z.enum(categoryStatusValues).optional(),
  includeAttributes: z.preprocess(parseBooleanQuery, z.boolean().optional()).default(false),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20)
});

const categoryIdParamsSchema = z.object({
  id: z.string().uuid()
});

const categoryAttributeParamsSchema = z.object({
  categoryId: z.string().uuid(),
  attributeId: z.string().uuid()
});

const categoryAttributeListParamsSchema = z.object({
  categoryId: z.string().uuid()
});

const createCategoryAttributeSchema = z.object({
  attributeTypeId: z.string().uuid(),
  label: z.string().trim().min(2).max(140),
  isRequired: z.boolean().default(false),
  isFilterable: z.boolean().default(false),
  options: jsonObjectSchema.nullable().optional(),
  validation: jsonObjectSchema.nullable().optional(),
  sortOrder: z.coerce.number().int().min(0).optional()
});

const updateCategoryAttributeSchema = z
  .object({
    label: z.string().trim().min(2).max(140).optional(),
    isRequired: z.boolean().optional(),
    isFilterable: z.boolean().optional(),
    isActive: z.boolean().optional(),
    options: jsonObjectSchema.nullable().optional(),
    validation: jsonObjectSchema.nullable().optional(),
    sortOrder: z.coerce.number().int().min(0).optional()
  })
  .refine((value) => Object.keys(value).length > 0, {
    message: 'At least one field is required'
  });

module.exports = {
  categoryAttributeListParamsSchema,
  categoryAttributeParamsSchema,
  categoryIdParamsSchema,
  createCategoryAttributeSchema,
  createCategorySchema,
  listCategoryQuerySchema,
  updateCategoryAttributeSchema,
  updateCategorySchema
};
