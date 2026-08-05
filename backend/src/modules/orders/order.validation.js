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

module.exports = {
  adminListOrderQuerySchema,
  cancelOrderSchema,
  completeOrderSchema,
  listOrderQuerySchema,
  orderIdParamsSchema
};
