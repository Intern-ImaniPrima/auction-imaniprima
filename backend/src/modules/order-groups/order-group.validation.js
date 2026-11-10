const { z } = require('zod');

const orderGroupIdParamsSchema = z.object({ id: z.string().uuid() });

const cancelOrderGroupSchema = z
  .object({ reason: z.string().trim().min(10).max(500).optional() })
  .strict()
  .default({});

const markOrderGroupPaidSchema = z
  .object({ note: z.string().trim().max(1000).optional() })
  .strict()
  .default({});

module.exports = { cancelOrderGroupSchema, markOrderGroupPaidSchema, orderGroupIdParamsSchema };
