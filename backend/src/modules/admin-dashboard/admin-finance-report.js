const prisma = require('../../config/prisma');
const {
  PAYMENT_SIMULATION_MODES,
  PAYMENT_STATUSES,
  PAYMENT_TARGET_TYPES
} = require('../../constants/payments');
const { WALLET_TRANSACTION_STATUSES, WALLET_TRANSACTION_TYPES } = require('../../constants/wallets');
const { paymentInclude, serializePayment } = require('../payments/payment.serializer');

const DEFAULT_PERIOD_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

function defaultFromDate(now = new Date()) {
  return new Date(now.getTime() - DEFAULT_PERIOD_DAYS * DAY_MS);
}

function resolvePeriod(query = {}, now = new Date()) {
  if (query.from && query.to) {
    return {
      from: query.from,
      to: query.to
    };
  }

  if (!query.from && query.to) {
    return {
      from: defaultFromDate(query.to),
      to: query.to
    };
  }

  if (query.from && !query.to) {
    return {
      from: query.from,
      to: query.from > now ? query.from : now
    };
  }

  return {
    from: defaultFromDate(now),
    to: now
  };
}

function dateRangeWhere(period) {
  return {
    gte: period.from,
    lte: period.to
  };
}

function roundMoney(value) {
  return Number(Number(value || 0).toFixed(2));
}

function aggregateCount(aggregate) {
  return aggregate._count?._all || 0;
}

function aggregateSum(aggregate, field) {
  return Number(aggregate._sum?.[field] || 0);
}

function createPaymentMetric() {
  return {
    count: 0,
    amount: 0
  };
}

function createPaymentMetricMap(values) {
  return Object.fromEntries(values.map((value) => [value, createPaymentMetric()]));
}

function addPaymentMetric(metric, count, amount) {
  metric.count += count;
  metric.amount = roundMoney(metric.amount + amount);
}

function buildSucceededPaymentModeSummary(rows) {
  const summary = createPaymentMetricMap(Object.values(PAYMENT_SIMULATION_MODES));

  rows.forEach((row) => {
    if (!summary[row.simulationMode]) {
      return;
    }

    addPaymentMetric(summary[row.simulationMode], row._count?._all || 0, roundMoney(row._sum?.amount));
  });

  return summary;
}

function walletTransactionDirection(type) {
  return type === WALLET_TRANSACTION_TYPES.PAYMENT ? 'DEBIT' : 'CREDIT';
}

function buildFinanceTransactionWhere(query, period) {
  const where = {
    createdAt: dateRangeWhere(period)
  };

  if (query.userId) where.userId = query.userId;
  if (query.type) where.type = query.type;
  if (query.status) where.status = query.status;

  if (query.targetType) {
    if (query.targetType === PAYMENT_TARGET_TYPES.AUCTION_ORDER) {
      where.AND = [
        ...(where.AND || []),
        {
          OR: [{ payment: { is: { targetType: query.targetType } } }, { referenceType: 'ORDER_GROUP' }]
        }
      ];
    } else {
      where.payment = {
        is: {
          targetType: query.targetType
        }
      };
    }
  }

  return where;
}

function buildPaymentReportWhere(query, period) {
  const where = {
    createdAt: dateRangeWhere(period)
  };

  if (query.payerId) where.payerId = query.payerId;
  if (query.markedPaidById) where.markedPaidById = query.markedPaidById;
  if (query.status) where.status = query.status;
  if (query.targetType) where.targetType = query.targetType;
  if (query.simulationMode) where.simulationMode = query.simulationMode;

  return where;
}

function createCurrencyPaymentSummary(currency) {
  return {
    currency,
    byStatus: createPaymentMetricMap(Object.values(PAYMENT_STATUSES))
  };
}

function buildPaymentReportSummary(rows) {
  const summary = {
    totalPayments: 0,
    byStatus: createPaymentMetricMap(Object.values(PAYMENT_STATUSES)),
    succeededBySimulationMode: createPaymentMetricMap(Object.values(PAYMENT_SIMULATION_MODES)),
    succeededByTargetType: createPaymentMetricMap(Object.values(PAYMENT_TARGET_TYPES)),
    currencies: []
  };
  const currencies = new Map();

  rows.forEach((row) => {
    const count = row._count?._all || 0;
    const amount = roundMoney(row._sum?.amount);
    const currencySummary = currencies.get(row.currency) || createCurrencyPaymentSummary(row.currency);

    summary.totalPayments += count;
    addPaymentMetric(summary.byStatus[row.status], count, amount);
    addPaymentMetric(currencySummary.byStatus[row.status], count, amount);

    if (row.status === PAYMENT_STATUSES.SUCCEEDED) {
      addPaymentMetric(summary.succeededBySimulationMode[row.simulationMode], count, amount);
      addPaymentMetric(summary.succeededByTargetType[row.targetType], count, amount);
    }

    currencies.set(row.currency, currencySummary);
  });

  summary.currencies = Array.from(currencies.values()).sort((left, right) =>
    left.currency.localeCompare(right.currency)
  );

  return summary;
}

function createCurrencyFinanceSummary(currency) {
  return {
    currency,
    topUps: { count: 0, amount: 0 },
    payments: { count: 0, amount: 0 },
    refunds: { count: 0, amount: 0 },
    failedTransactions: { count: 0, amount: 0 },
    netWalletFlow: 0
  };
}

function financeSummaryBucket(type) {
  if (type === WALLET_TRANSACTION_TYPES.TOP_UP) return 'topUps';
  if (type === WALLET_TRANSACTION_TYPES.PAYMENT) return 'payments';
  return 'refunds';
}

function buildFinanceTransactionSummary(rows) {
  const summary = {
    totalTransactions: 0,
    byType: {},
    byStatus: {},
    currencies: []
  };
  const currencies = new Map();

  rows.forEach((row) => {
    const count = row._count?._all || 0;
    const amount = roundMoney(row._sum?.amount);
    const currency = row.currency;
    const currencySummary = currencies.get(currency) || createCurrencyFinanceSummary(currency);

    summary.totalTransactions += count;
    summary.byType[row.type] = (summary.byType[row.type] || 0) + count;
    summary.byStatus[row.status] = (summary.byStatus[row.status] || 0) + count;

    if (row.status === WALLET_TRANSACTION_STATUSES.SUCCEEDED) {
      const bucket = currencySummary[financeSummaryBucket(row.type)];
      bucket.count += count;
      bucket.amount = roundMoney(bucket.amount + amount);

      const signedAmount = walletTransactionDirection(row.type) === 'DEBIT' ? -amount : amount;
      currencySummary.netWalletFlow = roundMoney(currencySummary.netWalletFlow + signedAmount);
    } else {
      currencySummary.failedTransactions.count += count;
      currencySummary.failedTransactions.amount = roundMoney(
        currencySummary.failedTransactions.amount + amount
      );
    }

    currencies.set(currency, currencySummary);
  });

  summary.currencies = Array.from(currencies.values()).sort((left, right) =>
    left.currency.localeCompare(right.currency)
  );

  return summary;
}

function serializeFinanceTransaction(transaction) {
  const amount = roundMoney(transaction.amount);
  const balanceBefore = roundMoney(transaction.balanceBefore);
  const balanceAfter = roundMoney(transaction.balanceAfter);
  const direction = walletTransactionDirection(transaction.type);
  const expectedBalanceDelta =
    transaction.status === WALLET_TRANSACTION_STATUSES.SUCCEEDED
      ? direction === 'DEBIT'
        ? -amount
        : amount
      : 0;
  const balanceDelta = roundMoney(balanceAfter - balanceBefore);

  return {
    id: transaction.id,
    walletId: transaction.walletId,
    userId: transaction.userId,
    paymentId: transaction.paymentId,
    type: transaction.type,
    status: transaction.status,
    direction,
    amount,
    signedAmount: expectedBalanceDelta,
    currency: transaction.currency,
    balanceBefore,
    balanceAfter,
    description: transaction.description,
    reference:
      transaction.referenceType || transaction.referenceId
        ? {
            type: transaction.referenceType,
            id: transaction.referenceId
          }
        : null,
    user: transaction.user
      ? {
          id: transaction.user.id,
          name: transaction.user.name,
          email: transaction.user.email,
          verificationStatus: transaction.user.verificationStatus
        }
      : null,
    payment: transaction.payment
      ? {
          id: transaction.payment.id,
          targetType: transaction.payment.targetType,
          simulationMode: transaction.payment.simulationMode,
          orderId: transaction.payment.orderId,
          rentalOrderId: transaction.payment.rentalOrderId,
          amount: roundMoney(transaction.payment.amount),
          currency: transaction.payment.currency,
          status: transaction.payment.status,
          paidAt: transaction.payment.paidAt,
          failedReason: transaction.payment.failedReason
        }
      : null,
    reconciliation: {
      balanceDelta,
      expectedBalanceDelta,
      balanceConsistent: Math.abs(balanceDelta - expectedBalanceDelta) < 0.005,
      paymentLinked:
        transaction.type === WALLET_TRANSACTION_TYPES.PAYMENT
          ? Boolean(
              transaction.payment || (transaction.referenceType === 'ORDER_GROUP' && transaction.referenceId)
            )
          : null
    },
    createdAt: transaction.createdAt
  };
}

async function getFinanceTransactionsReport(query = {}) {
  const period = resolvePeriod(query);
  const page = query.page || 1;
  const limit = query.limit || 20;
  const where = buildFinanceTransactionWhere(query, period);

  const [summaryRows, transactions] = await prisma.$transaction([
    prisma.walletTransaction.groupBy({
      by: ['currency', 'type', 'status'],
      where,
      _count: { _all: true },
      _sum: { amount: true }
    }),
    prisma.walletTransaction.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      skip: (page - 1) * limit,
      take: limit,
      include: {
        user: {
          select: { id: true, name: true, email: true, verificationStatus: true }
        },
        payment: {
          select: {
            id: true,
            targetType: true,
            simulationMode: true,
            orderId: true,
            rentalOrderId: true,
            amount: true,
            currency: true,
            status: true,
            paidAt: true,
            failedReason: true
          }
        }
      }
    })
  ]);

  const summary = buildFinanceTransactionSummary(summaryRows);

  return {
    period,
    summary,
    items: transactions.map(serializeFinanceTransaction),
    meta: {
      page,
      limit,
      total: summary.totalTransactions,
      totalPages: Math.ceil(summary.totalTransactions / limit)
    }
  };
}

async function getPaymentReport(query = {}) {
  const period = resolvePeriod(query);
  const page = query.page || 1;
  const limit = query.limit || 20;
  const where = buildPaymentReportWhere(query, period);

  const [summaryRows, payments] = await prisma.$transaction([
    prisma.payment.groupBy({
      by: ['currency', 'status', 'simulationMode', 'targetType'],
      where,
      _count: { _all: true },
      _sum: { amount: true }
    }),
    prisma.payment.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      skip: (page - 1) * limit,
      take: limit,
      include: paymentInclude
    })
  ]);

  const summary = buildPaymentReportSummary(summaryRows);

  return {
    period,
    summary,
    items: payments.map(serializePayment),
    meta: {
      page,
      limit,
      total: summary.totalPayments,
      totalPages: Math.ceil(summary.totalPayments / limit)
    }
  };
}

module.exports = {
  addPaymentMetric,
  aggregateCount,
  aggregateSum,
  buildSucceededPaymentModeSummary,
  createPaymentMetricMap,
  dateRangeWhere,
  getFinanceTransactionsReport,
  getPaymentReport,
  resolvePeriod,
  roundMoney
};
