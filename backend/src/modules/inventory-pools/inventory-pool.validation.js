const { z } = require('zod');
const { quantitySchema } = require('../../utils/rental-quantity');

const physicalReferenceSchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z0-9][A-Z0-9._:-]{1,63}$/);
const createSchema = z
  .object({
    physicalReference: physicalReferenceSchema,
    name: z.string().trim().min(2).max(160),
    totalQuantity: quantitySchema,
    ownerId: z.string().uuid().optional()
  })
  .strict();
const updateSchema = z
  .object({ name: z.string().trim().min(2).max(160).optional(), totalQuantity: quantitySchema.optional() })
  .strict()
  .refine((value) => Object.keys(value).length > 0, 'Isi perubahan nama atau jumlah stok.');
const listSchema = z.object({
  ownerId: z.string().uuid().optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20)
});
const idSchema = z.object({ id: z.string().uuid() });
const linkSchema = z.object({ assetId: z.string().uuid() }).strict();

module.exports = { createSchema, updateSchema, listSchema, idSchema, linkSchema };
