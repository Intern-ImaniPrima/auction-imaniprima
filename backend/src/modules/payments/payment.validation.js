const { z } = require('zod');

const {
  PAYMENT_SIMULATION_MODES,
  PAYMENT_STATUSES,
  PAYMENT_TARGET_TYPES
} = require('../../constants/payments');

const paymentSimulationModeValues = Object.values(PAYMENT_SIMULATION_MODES);
const paymentStatusValues = Object.values(PAYMENT_STATUSES);
const paymentTargetTypeValues = Object.values(PAYMENT_TARGET_TYPES);

const createPaymentSchema = z.object({
  targetType: z.enum(paymentTargetTypeValues),
  targetId: z.string().uuid()
});

const markPaymentPaidSchema = createPaymentSchema.extend({
  note: z.string().trim().min(2).max(1000).optional()
});

const listPaymentQuerySchema = z.object({
  status: z.enum(paymentStatusValues).optional(),
  targetType: z.enum(paymentTargetTypeValues).optional(),
  simulationMode: z.enum(paymentSimulationModeValues).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20)
});

const paymentIdParamsSchema = z.object({
  id: z.string().uuid()
});

const paymentReceiptParamsSchema = z.object({
  targetType: z.enum(paymentTargetTypeValues),
  targetId: z.string().uuid()
});

module.exports = {
  createPaymentSchema,
  listPaymentQuerySchema,
  markPaymentPaidSchema,
  paymentIdParamsSchema,
  paymentReceiptParamsSchema
};
