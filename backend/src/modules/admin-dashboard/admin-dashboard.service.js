const env = require('../../config/env');
const prisma = require('../../config/prisma');
const {
  OPERATIONAL_ALERT_CODES,
  OPERATIONAL_ALERT_SEVERITIES,
  OPERATIONAL_HEALTH_STATUSES,
  TIMESERIES_GRANULARITIES
} = require('../../constants/admin-dashboard');
const { ASSET_STATUSES, AVAILABILITY_STATUSES } = require('../../constants/assets');
const { AUCTION_STATUSES, AUCTION_TYPES } = require('../../constants/auctions');
const { ORDER_STATUSES } = require('../../constants/orders');
const {
  PAYMENT_SIMULATION_MODES,
  PAYMENT_STATUSES,
  PAYMENT_TARGET_TYPES
} = require('../../constants/payments');
const { RENTAL_ORDER_STATUSES } = require('../../constants/rentals');
const { SERVICE_REQUEST_STATUSES } = require('../../constants/service-requests');
const { USER_VERIFICATION_STATUSES } = require('../../constants/users');
const { VERIFICATION_REQUEST_STATUSES } = require('../../constants/verifications');
const { WALLET_TRANSACTION_STATUSES, WALLET_TRANSACTION_TYPES } = require('../../constants/wallets');
const { auditLogInclude, serializeAuditLog } = require('../audit-logs/audit-log.serializer');
const authEmailOutboxAdminService = require('../auth/auth-email-outbox-admin.service');
const notificationOutboxAdminService = require('../notifications/notification-outbox-admin.service');
const { paymentInclude, serializePayment } = require('../payments/payment.serializer');

const DEFAULT_PERIOD_DAYS = 30;
const RECENT_ACTIVITY_LIMIT = 10;
const DAY_MS = 24 * 60 * 60 * 1000;

function defaultFromDate(now = new Date()) {
  return new Date(now.getTime() - DEFAULT_PERIOD_DAYS * 24 * 60 * 60 * 1000);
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

function startOfUtcDay(date) {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
}

function addUtcDays(date, days) {
  return new Date(date.getTime() + days * DAY_MS);
}

function dateKey(date) {
  return date.toISOString().slice(0, 10);
}

function startOfTimeseriesBucket(date, granularity) {
  const day = startOfUtcDay(date);

  if (granularity === TIMESERIES_GRANULARITIES.WEEK) {
    const daysSinceMonday = (day.getUTCDay() + 6) % 7;
    return addUtcDays(day, -daysSinceMonday);
  }

  if (granularity === TIMESERIES_GRANULARITIES.MONTH) {
    return new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), 1));
  }

  return day;
}

function addTimeseriesBucket(date, granularity) {
  if (granularity === TIMESERIES_GRANULARITIES.WEEK) {
    return addUtcDays(date, 7);
  }

  if (granularity === TIMESERIES_GRANULARITIES.MONTH) {
    return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1));
  }

  return addUtcDays(date, 1);
}

function createEmptyTimeseriesPoint(key) {
  return {
    date: key,
    users: {
      newUsers: 0
    },
    directRental: {
      ordersCreated: 0,
      paidOrders: 0,
      grossPaymentAmount: 0
    },
    auction: {
      auctionsCreated: 0,
      bidsSubmitted: 0,
      ordersCreated: 0,
      paidOrders: 0,
      grossPaymentAmount: 0
    },
    finance: {
      topUpCount: 0,
      topUpAmount: 0,
      failedPayments: 0,
      succeededPaymentsBySimulationMode: createPaymentMetricMap(Object.values(PAYMENT_SIMULATION_MODES))
    }
  };
}

function buildTimeseriesBuckets(period, granularity) {
  const buckets = new Map();
  const end = startOfTimeseriesBucket(period.to, granularity);

  for (
    let cursor = startOfTimeseriesBucket(period.from, granularity);
    cursor <= end;
    cursor = addTimeseriesBucket(cursor, granularity)
  ) {
    const key = dateKey(cursor);
    buckets.set(key, createEmptyTimeseriesPoint(key));
  }

  return buckets;
}

function getTimeseriesPoint(buckets, value, granularity) {
  const key = dateKey(startOfTimeseriesBucket(value, granularity));

  if (!buckets.has(key)) {
    buckets.set(key, createEmptyTimeseriesPoint(key));
  }

  return buckets.get(key);
}

function groupRowsByField(rows, field) {
  return rows.reduce((result, row) => {
    result[row[field]] = row._count?._all || 0;
    return result;
  }, {});
}

function rolesToCounts(roles) {
  return roles.reduce((result, role) => {
    result[role.name] = role._count?.users || 0;
    return result;
  }, {});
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

function ratio(numerator, denominator) {
  if (!denominator) {
    return 0;
  }

  return Number(((numerator / denominator) * 100).toFixed(2));
}

function buildActionQueue({
  pendingVerifications,
  pendingAssetApprovals,
  openAuctions,
  pendingAuctionOrders,
  pendingRentalOrders,
  pendingServiceRequests
}) {
  return {
    pendingVerifications,
    pendingAssetApprovals,
    openAuctions,
    pendingAuctionOrders,
    pendingRentalOrders,
    pendingServiceRequests,
    total:
      pendingVerifications +
      pendingAssetApprovals +
      openAuctions +
      pendingAuctionOrders +
      pendingRentalOrders +
      pendingServiceRequests
  };
}

function positiveIntegerOrDefault(value, fallback) {
  return Number.isInteger(value) && value > 0 ? value : fallback;
}

function buildNotificationOutboxOperations(metrics) {
  const thresholds = {
    duePendingWarning: positiveIntegerOrDefault(env.notificationOutboxPendingWarningThreshold, 100),
    failedCritical: positiveIntegerOrDefault(env.notificationOutboxFailedCriticalThreshold, 1)
  };
  const alerts = [];
  const failedCount = metrics.byStatus.FAILED || 0;

  if (failedCount >= thresholds.failedCritical) {
    alerts.push({
      code: OPERATIONAL_ALERT_CODES.NOTIFICATION_OUTBOX_FAILED_EVENTS,
      severity: OPERATIONAL_ALERT_SEVERITIES.CRITICAL,
      message: 'Notification outbox has failed events that require admin retry',
      count: failedCount,
      threshold: thresholds.failedCritical
    });
  }

  if (metrics.duePending >= thresholds.duePendingWarning) {
    alerts.push({
      code: OPERATIONAL_ALERT_CODES.NOTIFICATION_OUTBOX_PENDING_BACKLOG,
      severity: OPERATIONAL_ALERT_SEVERITIES.WARNING,
      message: 'Notification outbox pending backlog reached the warning threshold',
      count: metrics.duePending,
      threshold: thresholds.duePendingWarning
    });
  }

  let status = OPERATIONAL_HEALTH_STATUSES.HEALTHY;

  if (alerts.some((alert) => alert.severity === OPERATIONAL_ALERT_SEVERITIES.CRITICAL)) {
    status = OPERATIONAL_HEALTH_STATUSES.CRITICAL;
  } else if (alerts.length > 0) {
    status = OPERATIONAL_HEALTH_STATUSES.WARNING;
  }

  return {
    ...metrics,
    status,
    thresholds,
    alerts
  };
}

function buildAuthEmailOutboxOperations(metrics) {
  const thresholds = {
    duePendingWarning: positiveIntegerOrDefault(env.authEmailOutboxPendingWarningThreshold, 25),
    expiredPendingWarning: positiveIntegerOrDefault(env.authEmailOutboxExpiredWarningThreshold, 1),
    failedCritical: positiveIntegerOrDefault(env.authEmailOutboxFailedCriticalThreshold, 1)
  };
  const alerts = [];
  const failedCount = metrics.byStatus.FAILED || 0;

  if (failedCount >= thresholds.failedCritical) {
    alerts.push({
      code: OPERATIONAL_ALERT_CODES.AUTH_EMAIL_OUTBOX_FAILED_EVENTS,
      severity: OPERATIONAL_ALERT_SEVERITIES.CRITICAL,
      message: 'Auth email outbox has failed deliveries; users must request fresh links',
      count: failedCount,
      threshold: thresholds.failedCritical
    });
  }

  if (metrics.expiredPending >= thresholds.expiredPendingWarning) {
    alerts.push({
      code: OPERATIONAL_ALERT_CODES.AUTH_EMAIL_OUTBOX_EXPIRED_EVENTS,
      severity: OPERATIONAL_ALERT_SEVERITIES.WARNING,
      message: 'Auth email outbox contains links that expired before delivery',
      count: metrics.expiredPending,
      threshold: thresholds.expiredPendingWarning
    });
  }

  if (metrics.duePending >= thresholds.duePendingWarning) {
    alerts.push({
      code: OPERATIONAL_ALERT_CODES.AUTH_EMAIL_OUTBOX_PENDING_BACKLOG,
      severity: OPERATIONAL_ALERT_SEVERITIES.WARNING,
      message: 'Auth email outbox deliverable backlog reached the warning threshold',
      count: metrics.duePending,
      threshold: thresholds.duePendingWarning
    });
  }

  let status = OPERATIONAL_HEALTH_STATUSES.HEALTHY;

  if (alerts.some((alert) => alert.severity === OPERATIONAL_ALERT_SEVERITIES.CRITICAL)) {
    status = OPERATIONAL_HEALTH_STATUSES.CRITICAL;
  } else if (alerts.length > 0) {
    status = OPERATIONAL_HEALTH_STATUSES.WARNING;
  }

  return {
    ...metrics,
    status,
    failedEventRecovery: 'REQUEST_FRESH_LINK',
    thresholds,
    alerts
  };
}

function roundMoney(value) {
  return Number(Number(value || 0).toFixed(2));
}

function walletTransactionDirection(type) {
  return type === WALLET_TRANSACTION_TYPES.PAYMENT ? 'DEBIT' : 'CREDIT';
}

function buildFinanceTransactionWhere(query, period) {
  const where = {
    createdAt: dateRangeWhere(period)
  };

  if (query.userId) {
    where.userId = query.userId;
  }

  if (query.type) {
    where.type = query.type;
  }

  if (query.status) {
    where.status = query.status;
  }

  if (query.targetType) {
    if (query.targetType === PAYMENT_TARGET_TYPES.AUCTION_ORDER) {
      where.AND = [
        ...(where.AND || []),
        {
          OR: [
            {
              payment: {
                is: {
                  targetType: query.targetType
                }
              }
            },
            {
              referenceType: 'ORDER_GROUP'
            }
          ]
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

  if (query.payerId) {
    where.payerId = query.payerId;
  }

  if (query.markedPaidById) {
    where.markedPaidById = query.markedPaidById;
  }

  if (query.status) {
    where.status = query.status;
  }

  if (query.targetType) {
    where.targetType = query.targetType;
  }

  if (query.simulationMode) {
    where.simulationMode = query.simulationMode;
  }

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
    topUps: {
      count: 0,
      amount: 0
    },
    payments: {
      count: 0,
      amount: 0
    },
    refunds: {
      count: 0,
      amount: 0
    },
    failedTransactions: {
      count: 0,
      amount: 0
    },
    netWalletFlow: 0
  };
}

function financeSummaryBucket(type) {
  if (type === WALLET_TRANSACTION_TYPES.TOP_UP) {
    return 'topUps';
  }

  if (type === WALLET_TRANSACTION_TYPES.PAYMENT) {
    return 'payments';
  }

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

async function getMarketplaceReport(query = {}) {
  const period = resolvePeriod(query);
  const periodCreatedAt = dateRangeWhere(period);

  const [
    newUsers,
    verifiedUsers,
    buyerUsers,
    vendorUsers,
    newAssets,
    activeAssets,
    availabilitySlots,
    availableSlots,
    reservedSlots,
    newServiceRequests,
    openServiceRequests,
    rentalOrdersCreated,
    rentalPaidOrders,
    rentalPaymentAggregate,
    auctionsCreated,
    forwardAuctionsCreated,
    reverseAuctionsCreated,
    openAuctions,
    closedAuctions,
    bidsSubmitted,
    auctionOrdersCreated,
    auctionPaidOrders,
    auctionPaymentAggregate,
    succeededPaymentsBySimulationModeRows,
    topUpAggregate,
    failedPayments
  ] = await prisma.$transaction([
    prisma.user.count({
      where: {
        createdAt: periodCreatedAt
      }
    }),
    prisma.user.count({
      where: {
        verificationStatus: USER_VERIFICATION_STATUSES.VERIFIED
      }
    }),
    prisma.user.count({
      where: {
        roles: {
          some: {
            role: {
              name: 'BUYER'
            }
          }
        }
      }
    }),
    prisma.user.count({
      where: {
        roles: {
          some: {
            role: {
              name: 'VENDOR'
            }
          }
        }
      }
    }),
    prisma.asset.count({
      where: {
        createdAt: periodCreatedAt
      }
    }),
    prisma.asset.count({
      where: {
        status: ASSET_STATUSES.ACTIVE
      }
    }),
    prisma.assetAvailability.count({
      where: {
        createdAt: periodCreatedAt
      }
    }),
    prisma.assetAvailability.count({
      where: {
        status: AVAILABILITY_STATUSES.AVAILABLE
      }
    }),
    prisma.assetAvailability.count({
      where: {
        status: AVAILABILITY_STATUSES.RESERVED
      }
    }),
    prisma.serviceRequest.count({
      where: {
        createdAt: periodCreatedAt
      }
    }),
    prisma.serviceRequest.count({
      where: {
        status: {
          in: [SERVICE_REQUEST_STATUSES.OPEN, SERVICE_REQUEST_STATUSES.ON_AUCTION]
        }
      }
    }),
    prisma.rentalOrder.count({
      where: {
        createdAt: periodCreatedAt
      }
    }),
    prisma.rentalOrder.count({
      where: {
        createdAt: periodCreatedAt,
        status: {
          in: [RENTAL_ORDER_STATUSES.CONFIRMED, RENTAL_ORDER_STATUSES.COMPLETED]
        }
      }
    }),
    prisma.payment.aggregate({
      where: {
        targetType: PAYMENT_TARGET_TYPES.RENTAL_ORDER,
        status: PAYMENT_STATUSES.SUCCEEDED,
        createdAt: periodCreatedAt
      },
      _count: {
        _all: true
      },
      _sum: {
        amount: true
      }
    }),
    prisma.auction.count({
      where: {
        createdAt: periodCreatedAt
      }
    }),
    prisma.auction.count({
      where: {
        auctionType: AUCTION_TYPES.FORWARD,
        createdAt: periodCreatedAt
      }
    }),
    prisma.auction.count({
      where: {
        auctionType: AUCTION_TYPES.REVERSE,
        createdAt: periodCreatedAt
      }
    }),
    prisma.auction.count({
      where: {
        status: AUCTION_STATUSES.OPEN
      }
    }),
    prisma.auction.count({
      where: {
        status: AUCTION_STATUSES.CLOSED,
        closedAt: periodCreatedAt
      }
    }),
    prisma.bid.count({
      where: {
        createdAt: periodCreatedAt
      }
    }),
    prisma.order.count({
      where: {
        createdAt: periodCreatedAt
      }
    }),
    prisma.order.count({
      where: {
        createdAt: periodCreatedAt,
        status: {
          in: [ORDER_STATUSES.CONFIRMED, ORDER_STATUSES.COMPLETED]
        }
      }
    }),
    prisma.payment.aggregate({
      where: {
        targetType: PAYMENT_TARGET_TYPES.AUCTION_ORDER,
        status: PAYMENT_STATUSES.SUCCEEDED,
        createdAt: periodCreatedAt
      },
      _count: {
        _all: true
      },
      _sum: {
        amount: true
      }
    }),
    prisma.payment.groupBy({
      by: ['simulationMode'],
      where: {
        status: PAYMENT_STATUSES.SUCCEEDED,
        createdAt: periodCreatedAt
      },
      _count: {
        _all: true
      },
      _sum: {
        amount: true
      }
    }),
    prisma.walletTransaction.aggregate({
      where: {
        type: WALLET_TRANSACTION_TYPES.TOP_UP,
        status: WALLET_TRANSACTION_STATUSES.SUCCEEDED,
        createdAt: periodCreatedAt
      },
      _count: {
        _all: true
      },
      _sum: {
        amount: true
      }
    }),
    prisma.payment.count({
      where: {
        status: PAYMENT_STATUSES.FAILED,
        createdAt: periodCreatedAt
      }
    })
  ]);

  return {
    period,
    users: {
      newUsers,
      verifiedUsers,
      buyerUsers,
      vendorUsers
    },
    supply: {
      newAssets,
      activeAssets,
      availabilitySlots,
      availableSlots,
      reservedSlots,
      reservationRate: ratio(reservedSlots, availableSlots + reservedSlots)
    },
    demand: {
      newServiceRequests,
      openServiceRequests
    },
    directRental: {
      ordersCreated: rentalOrdersCreated,
      paidOrders: rentalPaidOrders,
      grossPaymentAmount: aggregateSum(rentalPaymentAggregate, 'amount'),
      paymentCount: aggregateCount(rentalPaymentAggregate),
      paymentConversionRate: ratio(rentalPaidOrders, rentalOrdersCreated)
    },
    auction: {
      auctionsCreated,
      forwardCreated: forwardAuctionsCreated,
      reverseCreated: reverseAuctionsCreated,
      openAuctions,
      closedAuctions,
      bidsSubmitted,
      ordersCreated: auctionOrdersCreated,
      paidOrders: auctionPaidOrders,
      grossPaymentAmount: aggregateSum(auctionPaymentAggregate, 'amount'),
      paymentCount: aggregateCount(auctionPaymentAggregate),
      orderConversionRate: ratio(auctionOrdersCreated, auctionsCreated),
      paymentConversionRate: ratio(auctionPaidOrders, auctionOrdersCreated)
    },
    finance: {
      succeededPaymentsBySimulationMode: buildSucceededPaymentModeSummary(
        succeededPaymentsBySimulationModeRows
      ),
      topUps: {
        count: aggregateCount(topUpAggregate),
        amount: aggregateSum(topUpAggregate, 'amount')
      },
      failedPayments
    }
  };
}

async function getTimeseriesReport(query = {}) {
  const period = resolvePeriod(query);
  const granularity = query.granularity || TIMESERIES_GRANULARITIES.DAY;
  const periodCreatedAt = dateRangeWhere(period);
  const [users, rentalOrders, auctions, bids, orders, payments, topUps] = await prisma.$transaction([
    prisma.user.findMany({
      where: {
        createdAt: periodCreatedAt
      },
      select: {
        createdAt: true
      }
    }),
    prisma.rentalOrder.findMany({
      where: {
        createdAt: periodCreatedAt
      },
      select: {
        createdAt: true
      }
    }),
    prisma.auction.findMany({
      where: {
        createdAt: periodCreatedAt
      },
      select: {
        createdAt: true
      }
    }),
    prisma.bid.findMany({
      where: {
        createdAt: periodCreatedAt
      },
      select: {
        createdAt: true
      }
    }),
    prisma.order.findMany({
      where: {
        createdAt: periodCreatedAt
      },
      select: {
        createdAt: true
      }
    }),
    prisma.payment.findMany({
      where: {
        createdAt: periodCreatedAt,
        status: {
          in: [PAYMENT_STATUSES.SUCCEEDED, PAYMENT_STATUSES.FAILED]
        }
      },
      select: {
        amount: true,
        createdAt: true,
        simulationMode: true,
        status: true,
        targetType: true
      }
    }),
    prisma.walletTransaction.findMany({
      where: {
        type: WALLET_TRANSACTION_TYPES.TOP_UP,
        status: WALLET_TRANSACTION_STATUSES.SUCCEEDED,
        createdAt: periodCreatedAt
      },
      select: {
        amount: true,
        createdAt: true
      }
    })
  ]);

  const buckets = buildTimeseriesBuckets(period, granularity);

  users.forEach((user) => {
    getTimeseriesPoint(buckets, user.createdAt, granularity).users.newUsers += 1;
  });

  rentalOrders.forEach((rentalOrder) => {
    getTimeseriesPoint(buckets, rentalOrder.createdAt, granularity).directRental.ordersCreated += 1;
  });

  auctions.forEach((auction) => {
    getTimeseriesPoint(buckets, auction.createdAt, granularity).auction.auctionsCreated += 1;
  });

  bids.forEach((bid) => {
    getTimeseriesPoint(buckets, bid.createdAt, granularity).auction.bidsSubmitted += 1;
  });

  orders.forEach((order) => {
    getTimeseriesPoint(buckets, order.createdAt, granularity).auction.ordersCreated += 1;
  });

  payments.forEach((payment) => {
    const point = getTimeseriesPoint(buckets, payment.createdAt, granularity);

    if (payment.status === PAYMENT_STATUSES.FAILED) {
      point.finance.failedPayments += 1;
      return;
    }

    const simulationModeMetric = point.finance.succeededPaymentsBySimulationMode[payment.simulationMode];

    if (simulationModeMetric) {
      addPaymentMetric(simulationModeMetric, 1, Number(payment.amount || 0));
    }

    if (payment.targetType === PAYMENT_TARGET_TYPES.RENTAL_ORDER) {
      point.directRental.paidOrders += 1;
      point.directRental.grossPaymentAmount = roundMoney(
        point.directRental.grossPaymentAmount + Number(payment.amount || 0)
      );
      return;
    }

    if (payment.targetType === PAYMENT_TARGET_TYPES.AUCTION_ORDER) {
      point.auction.paidOrders += 1;
      point.auction.grossPaymentAmount = roundMoney(
        point.auction.grossPaymentAmount + Number(payment.amount || 0)
      );
    }
  });

  topUps.forEach((topUp) => {
    const point = getTimeseriesPoint(buckets, topUp.createdAt, granularity);
    point.finance.topUpCount += 1;
    point.finance.topUpAmount = roundMoney(point.finance.topUpAmount + Number(topUp.amount || 0));
  });

  return {
    period,
    granularity,
    points: Array.from(buckets.values()).sort((left, right) => left.date.localeCompare(right.date))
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
      _count: {
        _all: true
      },
      _sum: {
        amount: true
      }
    }),
    prisma.walletTransaction.findMany({
      where,
      orderBy: [
        {
          createdAt: 'desc'
        },
        {
          id: 'desc'
        }
      ],
      skip: (page - 1) * limit,
      take: limit,
      include: {
        user: {
          select: {
            id: true,
            name: true,
            email: true,
            verificationStatus: true
          }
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
      _count: {
        _all: true
      },
      _sum: {
        amount: true
      }
    }),
    prisma.payment.findMany({
      where,
      orderBy: [
        {
          createdAt: 'desc'
        },
        {
          id: 'desc'
        }
      ],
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

async function getSummary(query = {}) {
  const snapshotAt = new Date();
  const period = resolvePeriod(query, snapshotAt);
  const periodCreatedAt = dateRangeWhere(period);

  const [
    totalUsers,
    usersByStatus,
    usersByVerificationStatus,
    roles,
    verificationRequestsByStatus,
    pendingVerifications,
    assetsByStatus,
    pendingAssetApprovals,
    categoriesByStatus,
    auctionsByStatus,
    auctionsByType,
    openAuctions,
    serviceRequestsByStatus,
    pendingServiceRequests,
    ordersByStatus,
    pendingAuctionOrders,
    rentalOrdersByStatus,
    pendingRentalOrders,
    paymentsByStatus,
    succeededPaymentAggregate,
    succeededPaymentsBySimulationModeRows,
    walletAggregate,
    topUpAggregate,
    paymentTransactionAggregate,
    recentAuditLogs
  ] = await prisma.$transaction([
    prisma.user.count(),
    prisma.user.groupBy({
      by: ['status'],
      _count: {
        _all: true
      }
    }),
    prisma.user.groupBy({
      by: ['verificationStatus'],
      _count: {
        _all: true
      }
    }),
    prisma.role.findMany({
      orderBy: {
        name: 'asc'
      },
      include: {
        _count: {
          select: {
            users: true
          }
        }
      }
    }),
    prisma.verificationRequest.groupBy({
      by: ['status'],
      _count: {
        _all: true
      }
    }),
    prisma.verificationRequest.count({
      where: {
        status: VERIFICATION_REQUEST_STATUSES.PENDING
      }
    }),
    prisma.asset.groupBy({
      by: ['status'],
      _count: {
        _all: true
      }
    }),
    prisma.asset.count({
      where: {
        status: ASSET_STATUSES.PENDING_APPROVAL
      }
    }),
    prisma.category.groupBy({
      by: ['status'],
      _count: {
        _all: true
      }
    }),
    prisma.auction.groupBy({
      by: ['status'],
      _count: {
        _all: true
      }
    }),
    prisma.auction.groupBy({
      by: ['auctionType'],
      _count: {
        _all: true
      }
    }),
    prisma.auction.count({
      where: {
        status: AUCTION_STATUSES.OPEN
      }
    }),
    prisma.serviceRequest.groupBy({
      by: ['status'],
      _count: {
        _all: true
      }
    }),
    prisma.serviceRequest.count({
      where: {
        status: {
          in: [SERVICE_REQUEST_STATUSES.DRAFT, SERVICE_REQUEST_STATUSES.OPEN]
        }
      }
    }),
    prisma.order.groupBy({
      by: ['status'],
      _count: {
        _all: true
      }
    }),
    prisma.order.count({
      where: {
        status: ORDER_STATUSES.PENDING_PAYMENT
      }
    }),
    prisma.rentalOrder.groupBy({
      by: ['status'],
      _count: {
        _all: true
      }
    }),
    prisma.rentalOrder.count({
      where: {
        status: RENTAL_ORDER_STATUSES.PENDING_PAYMENT
      }
    }),
    prisma.payment.groupBy({
      by: ['status'],
      where: {
        createdAt: periodCreatedAt
      },
      _count: {
        _all: true
      }
    }),
    prisma.payment.aggregate({
      where: {
        status: PAYMENT_STATUSES.SUCCEEDED,
        createdAt: periodCreatedAt
      },
      _count: {
        _all: true
      },
      _sum: {
        amount: true
      }
    }),
    prisma.payment.groupBy({
      by: ['simulationMode'],
      where: {
        status: PAYMENT_STATUSES.SUCCEEDED,
        createdAt: periodCreatedAt
      },
      _count: {
        _all: true
      },
      _sum: {
        amount: true
      }
    }),
    prisma.wallet.aggregate({
      _count: {
        _all: true
      },
      _sum: {
        balance: true
      }
    }),
    prisma.walletTransaction.aggregate({
      where: {
        type: WALLET_TRANSACTION_TYPES.TOP_UP,
        status: WALLET_TRANSACTION_STATUSES.SUCCEEDED,
        createdAt: periodCreatedAt
      },
      _count: {
        _all: true
      },
      _sum: {
        amount: true
      }
    }),
    prisma.walletTransaction.aggregate({
      where: {
        type: WALLET_TRANSACTION_TYPES.PAYMENT,
        status: WALLET_TRANSACTION_STATUSES.SUCCEEDED,
        createdAt: periodCreatedAt
      },
      _count: {
        _all: true
      },
      _sum: {
        amount: true
      }
    }),
    prisma.auditLog.findMany({
      where: {
        createdAt: periodCreatedAt
      },
      orderBy: {
        createdAt: 'desc'
      },
      take: RECENT_ACTIVITY_LIMIT,
      include: auditLogInclude
    })
  ]);
  const [authEmailOutboxMetrics, notificationOutboxMetrics] = await Promise.all([
    authEmailOutboxAdminService.getMetrics(snapshotAt),
    notificationOutboxAdminService.getMetrics(snapshotAt)
  ]);

  return {
    period,
    users: {
      total: totalUsers,
      byStatus: groupRowsByField(usersByStatus, 'status'),
      byVerificationStatus: groupRowsByField(usersByVerificationStatus, 'verificationStatus'),
      byRole: rolesToCounts(roles)
    },
    verificationRequests: {
      byStatus: groupRowsByField(verificationRequestsByStatus, 'status')
    },
    marketplace: {
      assetsByStatus: groupRowsByField(assetsByStatus, 'status'),
      categoriesByStatus: groupRowsByField(categoriesByStatus, 'status'),
      serviceRequestsByStatus: groupRowsByField(serviceRequestsByStatus, 'status')
    },
    auctions: {
      byStatus: groupRowsByField(auctionsByStatus, 'status'),
      byType: groupRowsByField(auctionsByType, 'auctionType')
    },
    orders: {
      auctionOrdersByStatus: groupRowsByField(ordersByStatus, 'status'),
      rentalOrdersByStatus: groupRowsByField(rentalOrdersByStatus, 'status')
    },
    finance: {
      paymentsByStatus: groupRowsByField(paymentsByStatus, 'status'),
      succeededPayments: {
        count: aggregateCount(succeededPaymentAggregate),
        amount: aggregateSum(succeededPaymentAggregate, 'amount')
      },
      succeededPaymentsBySimulationMode: buildSucceededPaymentModeSummary(
        succeededPaymentsBySimulationModeRows
      ),
      wallets: {
        count: aggregateCount(walletAggregate),
        totalBalance: aggregateSum(walletAggregate, 'balance')
      },
      topUps: {
        count: aggregateCount(topUpAggregate),
        amount: aggregateSum(topUpAggregate, 'amount')
      },
      walletPayments: {
        count: aggregateCount(paymentTransactionAggregate),
        amount: aggregateSum(paymentTransactionAggregate, 'amount')
      }
    },
    actionQueue: buildActionQueue({
      pendingVerifications,
      pendingAssetApprovals,
      openAuctions,
      pendingAuctionOrders,
      pendingRentalOrders,
      pendingServiceRequests
    }),
    operations: {
      authEmailOutbox: buildAuthEmailOutboxOperations(authEmailOutboxMetrics),
      notificationOutbox: buildNotificationOutboxOperations(notificationOutboxMetrics)
    },
    recentActivity: recentAuditLogs.map(serializeAuditLog)
  };
}

module.exports = {
  getFinanceTransactionsReport,
  getMarketplaceReport,
  getPaymentReport,
  getSummary,
  getTimeseriesReport,
  resolvePeriod
};
