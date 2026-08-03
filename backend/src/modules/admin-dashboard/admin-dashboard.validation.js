const { z } = require('zod');

const { TIMESERIES_GRANULARITIES } = require('../../constants/admin-dashboard');
const {
  PAYMENT_SIMULATION_MODES,
  PAYMENT_STATUSES,
  PAYMENT_TARGET_TYPES
} = require('../../constants/payments');
const { WALLET_TRANSACTION_STATUSES, WALLET_TRANSACTION_TYPES } = require('../../constants/wallets');

const paymentTargetTypeValues = Object.values(PAYMENT_TARGET_TYPES);
const paymentSimulationModeValues = Object.values(PAYMENT_SIMULATION_MODES);
const paymentStatusValues = Object.values(PAYMENT_STATUSES);
const timeseriesGranularityValues = Object.values(TIMESERIES_GRANULARITIES);
const walletTransactionStatusValues = Object.values(WALLET_TRANSACTION_STATUSES);
const walletTransactionTypeValues = Object.values(WALLET_TRANSACTION_TYPES);

function validateDateRange(value, ctx) {
  if (value.from && value.to && value.from > value.to) {
    ctx.addIssue({
      code: 'custom',
      path: ['to'],
      message: 'End date must be after start date'
    });
  }
}

const dashboardSummaryQuerySchema = z
  .object({
    from: z.coerce.date().optional(),
    to: z.coerce.date().optional()
  })
  .superRefine(validateDateRange);

const timeseriesReportQuerySchema = z
  .object({
    from: z.coerce.date().optional(),
    to: z.coerce.date().optional(),
    granularity: z.enum(timeseriesGranularityValues).default(TIMESERIES_GRANULARITIES.DAY)
  })
  .superRefine(validateDateRange);

const financeTransactionReportQuerySchema = z
  .object({
    from: z.coerce.date().optional(),
    to: z.coerce.date().optional(),
    userId: z.string().uuid().optional(),
    type: z.enum(walletTransactionTypeValues).optional(),
    status: z.enum(walletTransactionStatusValues).optional(),
    targetType: z.enum(paymentTargetTypeValues).optional(),
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(20)
  })
  .superRefine((value, ctx) => {
    validateDateRange(value, ctx);

    if (value.targetType && value.type && value.type !== WALLET_TRANSACTION_TYPES.PAYMENT) {
      ctx.addIssue({
        code: 'custom',
        path: ['targetType'],
        message: 'Payment target type can only filter PAYMENT transactions'
      });
    }
  });

const paymentReportQuerySchema = z
  .object({
    from: z.coerce.date().optional(),
    to: z.coerce.date().optional(),
    payerId: z.string().uuid().optional(),
    markedPaidById: z.string().uuid().optional(),
    status: z.enum(paymentStatusValues).optional(),
    targetType: z.enum(paymentTargetTypeValues).optional(),
    simulationMode: z.enum(paymentSimulationModeValues).optional(),
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(20)
  })
  .superRefine((value, ctx) => {
    validateDateRange(value, ctx);

    if (value.markedPaidById && value.simulationMode === PAYMENT_SIMULATION_MODES.WALLET) {
      ctx.addIssue({
        code: 'custom',
        path: ['markedPaidById'],
        message: 'Marked-paid admin can only filter MARK_AS_PAID payments'
      });
    }
  });

module.exports = {
  dashboardSummaryQuerySchema,
  financeTransactionReportQuerySchema,
  paymentReportQuerySchema,
  timeseriesReportQuerySchema
};
