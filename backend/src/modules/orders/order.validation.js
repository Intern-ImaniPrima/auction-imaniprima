const { z } = require('zod');
const { readinessTrackingFields } = require('../tracking/tracking.validation');

const { ORDER_STATUSES, ORDER_TYPES } = require('../../constants/orders');
const { positiveMoneySchema } = require('../../utils/money');

const orderStatusValues = Object.values(ORDER_STATUSES);
const orderTypeValues = Object.values(ORDER_TYPES);

const listOrderQuerySchema = z.object({
  status: z.enum(orderStatusValues).optional(),
  orderType: z.enum(orderTypeValues).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20)
});

const adminListOrderQuerySchema = listOrderQuerySchema.extend({
  search: z.string().trim().min(2).max(120).optional()
});

const listOrderWorkspaceQuerySchema = z.object({
  q: z.string().trim().min(1).max(120).optional(),
  statusGroup: z.enum(['ALL', 'ACTION_REQUIRED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED']).default('ALL'),
  kind: z.enum(['ALL', 'AUCTION', 'RENTAL']).default('ALL'),
  sort: z.enum(['PRIORITY', 'NEWEST', 'SERVICE_ASC', 'AMOUNT_DESC']).default('PRIORITY'),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(24).default(6)
});

const orderIdParamsSchema = z.object({
  id: z.string().uuid()
});

const cancelOrderSchema = z
  .object({
    reason: z.string().trim().min(10).max(500).optional()
  })
  .default({});

const completeOrderSchema = z.object({
  completionNote: z.string().trim().min(10).max(1000)
});

const acknowledgeOrderSchema = z
  .object({ ...readinessTrackingFields, note: z.string().trim().max(500).optional() })
  .strict()
  .default({});

const orderChangeParamsSchema = z.object({
  id: z.string().uuid(),
  requestId: z.string().uuid()
});

// The package price for the new schedule; leaving it out keeps the agreed price.
const proposeOrderChangeSchema = z
  .object({
    startAt: z.coerce.date(),
    endAt: z.coerce.date(),
    amount: positiveMoneySchema.optional(),
    note: z.string().trim().max(500).optional()
  })
  .strict()
  .refine((value) => value.endAt > value.startAt, {
    path: ['endAt'],
    message: 'endAt must be after startAt'
  });

const answerOrderChangeSchema = z
  .object({ note: z.string().trim().max(500).optional() })
  .strict()
  .default({});

module.exports = {
  answerOrderChangeSchema,
  orderChangeParamsSchema,
  proposeOrderChangeSchema,
  acknowledgeOrderSchema,
  adminListOrderQuerySchema,
  cancelOrderSchema,
  completeOrderSchema,
  listOrderQuerySchema,
  listOrderWorkspaceQuerySchema,
  orderIdParamsSchema
};
