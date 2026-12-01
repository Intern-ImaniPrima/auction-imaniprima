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

const DAY_MS = 24 * 60 * 60 * 1000;
const MIN_REPORT_YEAR = 2000;
const MAX_REPORT_YEAR = 2100;
const MAX_TIMESERIES_DAYS_BY_GRANULARITY = {
  [TIMESERIES_GRANULARITIES.DAY]: 366,
  [TIMESERIES_GRANULARITIES.WEEK]: 366 * 5,
  [TIMESERIES_GRANULARITIES.MONTH]: 366 * 10
};

function validateDateBounds(value, ctx) {
  for (const field of ['from', 'to']) {
    const date = value[field];
    if (!date) continue;
    const year = date.getUTCFullYear();
    if (year < MIN_REPORT_YEAR || year > MAX_REPORT_YEAR) {
      ctx.addIssue({
        code: 'custom',
        path: [field],
        message: `Date year must be between ${MIN_REPORT_YEAR} and ${MAX_REPORT_YEAR}`
      });
    }
  }
}

function validateDateRange(value, ctx) {
  validateDateBounds(value, ctx);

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
  .superRefine((value, ctx) => {
    validateDateRange(value, ctx);

    if (value.from && value.to && value.to >= value.from) {
      const maxDays = MAX_TIMESERIES_DAYS_BY_GRANULARITY[value.granularity] || 366;
      const spanDays = (value.to.getTime() - value.from.getTime()) / DAY_MS;
      if (spanDays > maxDays) {
        ctx.addIssue({
          code: 'custom',
          path: ['to'],
          message: `Timeseries date range cannot exceed ${maxDays} days for ${value.granularity} granularity`
        });
      }
    }
  });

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
