const { z } = require('zod');
const { quantitySchema } = require('../../utils/rental-quantity');

const paramsSchema = z.object({ id: z.string().uuid(), maintenanceId: z.string().uuid().optional() });
const querySchema = z.object({
  status: z.enum(['ACTIVE', 'CANCELLED']).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20)
});
const createSchema = z
  .object({
    clientRequestId: z.string().uuid(),
    startAt: z.iso.datetime({ offset: true }).transform((value) => new Date(value)),
    endAt: z.iso.datetime({ offset: true }).transform((value) => new Date(value)),
    quantity: quantitySchema,
    reason: z.string().trim().min(10).max(500)
  })
  .strict()
  .refine((value) => value.endAt > value.startAt, {
    path: ['endAt'],
    message: 'Waktu selesai maintenance harus setelah mulai.'
  });

module.exports = { paramsSchema, querySchema, createSchema, cancelSchema: z.object({}).strict().default({}) };
