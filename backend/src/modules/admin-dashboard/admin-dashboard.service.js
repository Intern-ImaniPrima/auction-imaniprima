const prisma = require('../../config/prisma');
const { ASSET_STATUSES, AVAILABILITY_STATUSES } = require('../../constants/assets');
const { AUCTION_STATUSES, AUCTION_TYPES } = require('../../constants/auctions');
const { ORDER_STATUSES } = require('../../constants/orders');
const { PAYMENT_STATUSES, PAYMENT_TARGET_TYPES } = require('../../constants/payments');
const { RENTAL_ORDER_STATUSES } = require('../../constants/rentals');
const { SERVICE_REQUEST_STATUSES } = require('../../constants/service-requests');
const { USER_VERIFICATION_STATUSES } = require('../../constants/users');
const { VERIFICATION_REQUEST_STATUSES } = require('../../constants/verifications');
const { WALLET_TRANSACTION_STATUSES, WALLET_TRANSACTION_TYPES } = require('../../constants/wallets');
const { auditLogInclude, serializeAuditLog } = require('../audit-logs/audit-log.serializer');
const authEmailOutboxAdminService = require('../auth/auth-email-outbox-admin.service');
const notificationOutboxAdminService = require('../notifications/notification-outbox-admin.service');
const {
  buildAuthEmailOutboxOperations,
  buildNotificationOutboxOperations
} = require('./admin-outbox-health');
const {
  aggregateCount,
  aggregateSum,
  buildSucceededPaymentModeSummary,
  dateRangeWhere,
  getFinanceTransactionsReport,
  getPaymentReport,
  resolvePeriod
} = require('./admin-finance-report');
const { getTimeseriesReport } = require('./admin-timeseries');

const RECENT_ACTIVITY_LIMIT = 10;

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
    prisma.user.count({ where: { createdAt: periodCreatedAt } }),
    prisma.user.count({ where: { verificationStatus: USER_VERIFICATION_STATUSES.VERIFIED } }),
    prisma.user.count({ where: { roles: { some: { role: { name: 'BUYER' } } } } }),
    prisma.user.count({ where: { roles: { some: { role: { name: 'VENDOR' } } } } }),
    prisma.asset.count({ where: { createdAt: periodCreatedAt } }),
    prisma.asset.count({ where: { status: ASSET_STATUSES.ACTIVE } }),
    prisma.assetAvailability.count({ where: { createdAt: periodCreatedAt } }),
    prisma.assetAvailability.count({ where: { status: AVAILABILITY_STATUSES.AVAILABLE } }),
    prisma.assetAvailability.count({ where: { status: AVAILABILITY_STATUSES.RESERVED } }),
    prisma.serviceRequest.count({ where: { createdAt: periodCreatedAt } }),
    prisma.serviceRequest.count({
      where: { status: { in: [SERVICE_REQUEST_STATUSES.OPEN, SERVICE_REQUEST_STATUSES.ON_AUCTION] } }
    }),
    prisma.rentalOrder.count({ where: { createdAt: periodCreatedAt } }),
    prisma.rentalOrder.count({
      where: {
        createdAt: periodCreatedAt,
        status: { in: [RENTAL_ORDER_STATUSES.CONFIRMED, RENTAL_ORDER_STATUSES.COMPLETED] }
      }
    }),
    prisma.payment.aggregate({
      where: {
        targetType: PAYMENT_TARGET_TYPES.RENTAL_ORDER,
        status: PAYMENT_STATUSES.SUCCEEDED,
        createdAt: periodCreatedAt
      },
      _count: { _all: true },
      _sum: { amount: true }
    }),
    prisma.auction.count({ where: { createdAt: periodCreatedAt } }),
    prisma.auction.count({ where: { auctionType: AUCTION_TYPES.FORWARD, createdAt: periodCreatedAt } }),
    prisma.auction.count({ where: { auctionType: AUCTION_TYPES.REVERSE, createdAt: periodCreatedAt } }),
    prisma.auction.count({ where: { status: AUCTION_STATUSES.OPEN } }),
    prisma.auction.count({ where: { status: AUCTION_STATUSES.CLOSED, closedAt: periodCreatedAt } }),
    prisma.bid.count({ where: { createdAt: periodCreatedAt } }),
    prisma.order.count({ where: { createdAt: periodCreatedAt } }),
    prisma.order.count({
      where: {
        createdAt: periodCreatedAt,
        status: { in: [ORDER_STATUSES.CONFIRMED, ORDER_STATUSES.COMPLETED] }
      }
    }),
    prisma.payment.aggregate({
      where: {
        targetType: PAYMENT_TARGET_TYPES.AUCTION_ORDER,
        status: PAYMENT_STATUSES.SUCCEEDED,
        createdAt: periodCreatedAt
      },
      _count: { _all: true },
      _sum: { amount: true }
    }),
    prisma.payment.groupBy({
      by: ['simulationMode'],
      where: { status: PAYMENT_STATUSES.SUCCEEDED, createdAt: periodCreatedAt },
      _count: { _all: true },
      _sum: { amount: true }
    }),
    prisma.walletTransaction.aggregate({
      where: {
        type: WALLET_TRANSACTION_TYPES.TOP_UP,
        status: WALLET_TRANSACTION_STATUSES.SUCCEEDED,
        createdAt: periodCreatedAt
      },
      _count: { _all: true },
      _sum: { amount: true }
    }),
    prisma.payment.count({ where: { status: PAYMENT_STATUSES.FAILED, createdAt: periodCreatedAt } })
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
    assetsByStatus,
    categoriesByStatus,
    auctionsByStatus,
    auctionsByType,
    serviceRequestsByStatus,
    ordersByStatus,
    rentalOrdersByStatus,
    paymentsByStatus,
    succeededPaymentAggregate,
    succeededPaymentsBySimulationModeRows,
    walletAggregate,
    topUpAggregate,
    paymentTransactionAggregate,
    recentAuditLogs
  ] = await prisma.$transaction([
    prisma.user.count(),
    prisma.user.groupBy({ by: ['status'], _count: { _all: true } }),
    prisma.user.groupBy({ by: ['verificationStatus'], _count: { _all: true } }),
    prisma.role.findMany({
      orderBy: { name: 'asc' },
      include: { _count: { select: { users: true } } }
    }),
    prisma.verificationRequest.groupBy({ by: ['status'], _count: { _all: true } }),
    prisma.asset.groupBy({ by: ['status'], _count: { _all: true } }),
    prisma.category.groupBy({ by: ['status'], _count: { _all: true } }),
    prisma.auction.groupBy({ by: ['status'], _count: { _all: true } }),
    prisma.auction.groupBy({ by: ['auctionType'], _count: { _all: true } }),
    prisma.serviceRequest.groupBy({ by: ['status'], _count: { _all: true } }),
    prisma.order.groupBy({ by: ['status'], _count: { _all: true } }),
    prisma.rentalOrder.groupBy({ by: ['status'], _count: { _all: true } }),
    prisma.payment.groupBy({
      by: ['status'],
      where: { createdAt: periodCreatedAt },
      _count: { _all: true }
    }),
    prisma.payment.aggregate({
      where: { status: PAYMENT_STATUSES.SUCCEEDED, createdAt: periodCreatedAt },
      _count: { _all: true },
      _sum: { amount: true }
    }),
    prisma.payment.groupBy({
      by: ['simulationMode'],
      where: { status: PAYMENT_STATUSES.SUCCEEDED, createdAt: periodCreatedAt },
      _count: { _all: true },
      _sum: { amount: true }
    }),
    prisma.wallet.aggregate({
      _count: { _all: true },
      _sum: { balance: true }
    }),
    prisma.walletTransaction.aggregate({
      where: {
        type: WALLET_TRANSACTION_TYPES.TOP_UP,
        status: WALLET_TRANSACTION_STATUSES.SUCCEEDED,
        createdAt: periodCreatedAt
      },
      _count: { _all: true },
      _sum: { amount: true }
    }),
    prisma.walletTransaction.aggregate({
      where: {
        type: WALLET_TRANSACTION_TYPES.PAYMENT,
        status: WALLET_TRANSACTION_STATUSES.SUCCEEDED,
        createdAt: periodCreatedAt
      },
      _count: { _all: true },
      _sum: { amount: true }
    }),
    prisma.auditLog.findMany({
      where: { createdAt: periodCreatedAt },
      orderBy: { createdAt: 'desc' },
      take: RECENT_ACTIVITY_LIMIT,
      include: auditLogInclude
    })
  ]);
  const [authEmailOutboxMetrics, notificationOutboxMetrics] = await Promise.all([
    authEmailOutboxAdminService.getMetrics(snapshotAt),
    notificationOutboxAdminService.getMetrics(snapshotAt)
  ]);

  const verificationStatusMap = groupRowsByField(verificationRequestsByStatus, 'status');
  const assetStatusMap = groupRowsByField(assetsByStatus, 'status');
  const auctionStatusMap = groupRowsByField(auctionsByStatus, 'status');
  const serviceRequestStatusMap = groupRowsByField(serviceRequestsByStatus, 'status');
  const orderStatusMap = groupRowsByField(ordersByStatus, 'status');
  const rentalOrderStatusMap = groupRowsByField(rentalOrdersByStatus, 'status');

  return {
    period,
    users: {
      total: totalUsers,
      byStatus: groupRowsByField(usersByStatus, 'status'),
      byVerificationStatus: groupRowsByField(usersByVerificationStatus, 'verificationStatus'),
      byRole: rolesToCounts(roles)
    },
    verificationRequests: {
      byStatus: verificationStatusMap
    },
    marketplace: {
      assetsByStatus: assetStatusMap,
      categoriesByStatus: groupRowsByField(categoriesByStatus, 'status'),
      serviceRequestsByStatus: serviceRequestStatusMap
    },
    auctions: {
      byStatus: auctionStatusMap,
      byType: groupRowsByField(auctionsByType, 'auctionType')
    },
    orders: {
      auctionOrdersByStatus: orderStatusMap,
      rentalOrdersByStatus: rentalOrderStatusMap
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
      pendingVerifications: verificationStatusMap[VERIFICATION_REQUEST_STATUSES.PENDING] || 0,
      pendingAssetApprovals: assetStatusMap[ASSET_STATUSES.PENDING_APPROVAL] || 0,
      openAuctions: auctionStatusMap[AUCTION_STATUSES.OPEN] || 0,
      pendingAuctionOrders: orderStatusMap[ORDER_STATUSES.PENDING_PAYMENT] || 0,
      pendingRentalOrders: rentalOrderStatusMap[RENTAL_ORDER_STATUSES.PENDING_PAYMENT] || 0,
      pendingServiceRequests:
        (serviceRequestStatusMap[SERVICE_REQUEST_STATUSES.DRAFT] || 0) +
        (serviceRequestStatusMap[SERVICE_REQUEST_STATUSES.OPEN] || 0)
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
