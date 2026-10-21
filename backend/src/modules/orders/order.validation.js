const { z } = require('zod');

const { ORDER_STATUSES, ORDER_TYPES } = require('../../constants/orders');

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

const acknowledgeOrderSchema = z.object({ note: z.string().trim().max(500).optional() }).default({});

module.exports = {
  acknowledgeOrderSchema,
  adminListOrderQuerySchema,
  cancelOrderSchema,
  completeOrderSchema,
  listOrderQuerySchema,
  listOrderWorkspaceQuerySchema,
  orderIdParamsSchema
};
