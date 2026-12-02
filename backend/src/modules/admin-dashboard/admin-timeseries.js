const prisma = require('../../config/prisma');
const { TIMESERIES_GRANULARITIES } = require('../../constants/admin-dashboard');
const {
  PAYMENT_SIMULATION_MODES,
  PAYMENT_STATUSES,
  PAYMENT_TARGET_TYPES
} = require('../../constants/payments');
const {
  addPaymentMetric,
  createPaymentMetricMap,
  resolvePeriod,
  roundMoney
} = require('./admin-finance-report');

const DAY_MS = 24 * 60 * 60 * 1000;
const SQL_GRANULARITY = Object.freeze({
  [TIMESERIES_GRANULARITIES.DAY]: 'day',
  [TIMESERIES_GRANULARITIES.WEEK]: 'week',
  [TIMESERIES_GRANULARITIES.MONTH]: 'month'
});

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
  const date = value instanceof Date ? value : new Date(value);
  const key = dateKey(startOfTimeseriesBucket(date, granularity));

  if (!buckets.has(key)) {
    buckets.set(key, createEmptyTimeseriesPoint(key));
  }

  return buckets.get(key);
}

/**
 * Aggregates marketplace timeseries metrics directly in PostgreSQL using DATE_TRUNC so node memory
 * stays bounded by bucket count rather than total historical row count.
 */
async function getTimeseriesReport(query = {}) {
  const period = resolvePeriod(query);
  const granularity = query.granularity || TIMESERIES_GRANULARITIES.DAY;
  const sqlUnit = SQL_GRANULARITY[granularity] || 'day';

  const [userRows, rentalOrderRows, auctionRows, bidRows, orderRows, paymentRows, topUpRows] =
    await prisma.$transaction([
      prisma.$queryRaw`
        SELECT DATE_TRUNC(${sqlUnit}, created_at) AS bucket, COUNT(*)::int AS count
        FROM users
        WHERE created_at >= ${period.from} AND created_at <= ${period.to}
        GROUP BY 1
      `,
      prisma.$queryRaw`
        SELECT DATE_TRUNC(${sqlUnit}, created_at) AS bucket, COUNT(*)::int AS count
        FROM rental_orders
        WHERE created_at >= ${period.from} AND created_at <= ${period.to}
        GROUP BY 1
      `,
      prisma.$queryRaw`
        SELECT DATE_TRUNC(${sqlUnit}, created_at) AS bucket, COUNT(*)::int AS count
        FROM auctions
        WHERE created_at >= ${period.from} AND created_at <= ${period.to}
        GROUP BY 1
      `,
      prisma.$queryRaw`
        SELECT DATE_TRUNC(${sqlUnit}, created_at) AS bucket, COUNT(*)::int AS count
        FROM bids
        WHERE created_at >= ${period.from} AND created_at <= ${period.to}
        GROUP BY 1
      `,
      prisma.$queryRaw`
        SELECT DATE_TRUNC(${sqlUnit}, created_at) AS bucket, COUNT(*)::int AS count
        FROM orders
        WHERE created_at >= ${period.from} AND created_at <= ${period.to}
        GROUP BY 1
      `,
      prisma.$queryRaw`
        SELECT
          DATE_TRUNC(${sqlUnit}, created_at) AS bucket,
          status::text AS status,
          simulation_mode::text AS "simulationMode",
          target_type::text AS "targetType",
          COUNT(*)::int AS count,
          COALESCE(SUM(amount), 0)::numeric(14, 2) AS amount
        FROM payments
        WHERE created_at >= ${period.from}
          AND created_at <= ${period.to}
          AND status IN ('SUCCEEDED'::"PaymentStatus", 'FAILED'::"PaymentStatus")
        GROUP BY 1, 2, 3, 4
      `,
      prisma.$queryRaw`
        SELECT
          DATE_TRUNC(${sqlUnit}, created_at) AS bucket,
          COUNT(*)::int AS count,
          COALESCE(SUM(amount), 0)::numeric(14, 2) AS amount
        FROM wallet_transactions
        WHERE type = 'TOP_UP'::"WalletTransactionType"
          AND status = 'SUCCEEDED'::"WalletTransactionStatus"
          AND created_at >= ${period.from}
          AND created_at <= ${period.to}
        GROUP BY 1
      `
    ]);

  const buckets = buildTimeseriesBuckets(period, granularity);

  userRows.forEach((row) => {
    getTimeseriesPoint(buckets, row.bucket, granularity).users.newUsers += Number(row.count || 0);
  });

  rentalOrderRows.forEach((row) => {
    getTimeseriesPoint(buckets, row.bucket, granularity).directRental.ordersCreated += Number(row.count || 0);
  });

  auctionRows.forEach((row) => {
    getTimeseriesPoint(buckets, row.bucket, granularity).auction.auctionsCreated += Number(row.count || 0);
  });

  bidRows.forEach((row) => {
    getTimeseriesPoint(buckets, row.bucket, granularity).auction.bidsSubmitted += Number(row.count || 0);
  });

  orderRows.forEach((row) => {
    getTimeseriesPoint(buckets, row.bucket, granularity).auction.ordersCreated += Number(row.count || 0);
  });

  paymentRows.forEach((row) => {
    const point = getTimeseriesPoint(buckets, row.bucket, granularity);
    const count = Number(row.count || 0);
    const amount = Number(row.amount || 0);

    if (row.status === PAYMENT_STATUSES.FAILED) {
      point.finance.failedPayments += count;
      return;
    }

    const simulationModeMetric = point.finance.succeededPaymentsBySimulationMode[row.simulationMode];
    if (simulationModeMetric) {
      addPaymentMetric(simulationModeMetric, count, amount);
    }

    if (row.targetType === PAYMENT_TARGET_TYPES.RENTAL_ORDER) {
      point.directRental.paidOrders += count;
      point.directRental.grossPaymentAmount = roundMoney(point.directRental.grossPaymentAmount + amount);
      return;
    }

    if (row.targetType === PAYMENT_TARGET_TYPES.AUCTION_ORDER) {
      point.auction.paidOrders += count;
      point.auction.grossPaymentAmount = roundMoney(point.auction.grossPaymentAmount + amount);
    }
  });

  topUpRows.forEach((row) => {
    const point = getTimeseriesPoint(buckets, row.bucket, granularity);
    point.finance.topUpCount += Number(row.count || 0);
    point.finance.topUpAmount = roundMoney(point.finance.topUpAmount + Number(row.amount || 0));
  });

  return {
    period,
    granularity,
    points: Array.from(buckets.values()).sort((left, right) => left.date.localeCompare(right.date))
  };
}

module.exports = {
  getTimeseriesReport
};
