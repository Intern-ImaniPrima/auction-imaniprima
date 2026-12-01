const env = require('../../config/env');
const prisma = require('../../config/prisma');
const { releaseAvailability } = require('../availabilities/availability-release.service');
const { NOTIFICATION_TYPES } = require('../../constants/notifications');
const { ORDER_TIMELINE_EVENT_TYPES } = require('../../constants/order-timeline');
const { ORDER_STATUSES } = require('../../constants/orders');
const { PAYMENT_TARGET_TYPES } = require('../../constants/payments');
const logger = require('../../utils/logger');
const auditLogService = require('../audit-logs/audit-log.service');
const notificationService = require('../notifications/notification.service');
const { cancelOrderGroup } = require('../order-groups/order-group-lifecycle');
const orderTimelineService = require('../order-timeline/order-timeline.service');

let intervalId = null;
let startupTimeoutId = null;
let running = false;

function assertValidRunOptions(now, batchSize, orderIds) {
  if (!(now instanceof Date) || Number.isNaN(now.getTime())) {
    throw new TypeError('now must be a valid Date');
  }

  if (!Number.isInteger(batchSize) || batchSize <= 0) {
    throw new TypeError('batchSize must be a positive integer');
  }

  if (
    orderIds !== null &&
    (!Array.isArray(orderIds) ||
      orderIds.length === 0 ||
      orderIds.some((id) => typeof id !== 'string' || !id))
  ) {
    throw new TypeError('orderIds must be a non-empty array of IDs when provided');
  }
}

async function expireOrder(order, now) {
  if (order.orderGroupId) {
    // The whole multi-Seller group shares one deadline and expires together.
    return prisma.$transaction((tx) =>
      cancelOrderGroup(tx, order.orderGroupId, { reason: 'PAYMENT_EXPIRED', now })
    );
  }
  return prisma.$transaction(async (tx) => {
    const statusUpdate = await tx.order.updateMany({
      where: {
        id: order.id,
        status: ORDER_STATUSES.PENDING_PAYMENT,
        paymentExpiresAt: {
          lte: now
        }
      },
      data: {
        status: ORDER_STATUSES.CANCELLED,
        cancelledAt: now
      }
    });

    if (statusUpdate.count !== 1) {
      return false;
    }

    let availabilityReleased = false;

    if (order.availabilityId) {
      const release = await releaseAvailability(tx, order.availabilityId);
      availabilityReleased = release.count === 1;
    }

    await orderTimelineService.recordStatusChanged(tx, {
      targetType: PAYMENT_TARGET_TYPES.AUCTION_ORDER,
      targetId: order.id,
      actorId: null,
      eventType: ORDER_TIMELINE_EVENT_TYPES.CANCELLED,
      fromStatus: ORDER_STATUSES.PENDING_PAYMENT,
      toStatus: ORDER_STATUSES.CANCELLED,
      occurredAt: now,
      title: 'Batas pembayaran berakhir',
      message: 'Auction order dibatalkan otomatis karena melewati batas waktu pembayaran.',
      metadata: {
        reason: 'PAYMENT_EXPIRED',
        paymentExpiresAt: order.paymentExpiresAt.toISOString(),
        availabilityReleased
      }
    });

    await notificationService.createManyForUsers(tx, [
      {
        userId: order.buyerId,
        type: NOTIFICATION_TYPES.ORDER_CANCELLED,
        title: 'Auction order kedaluwarsa',
        message: 'Auction order dibatalkan otomatis karena batas waktu pembayaran telah berakhir.',
        referenceType: order.orderType,
        referenceId: order.id
      },
      {
        userId: order.vendorId,
        type: NOTIFICATION_TYPES.ORDER_CANCELLED,
        title: 'Auction order kedaluwarsa',
        message: 'Availability dilepas karena buyer tidak menyelesaikan pembayaran tepat waktu.',
        referenceType: order.orderType,
        referenceId: order.id
      }
    ]);

    await auditLogService.createSafely(
      {
        actorId: null,
        actorRole: 'SYSTEM',
        action: 'AUCTION_ORDER_PAYMENT_EXPIRED',
        entityType: 'Order',
        entityId: order.id,
        statusCode: 200,
        metadata: {
          scheduler: 'auction-order-payment-expiry',
          paymentExpiresAt: order.paymentExpiresAt.toISOString(),
          expiredAt: now.toISOString(),
          availabilityId: order.availabilityId,
          availabilityReleased
        }
      },
      tx
    );

    return true;
  });
}

const MAX_EXPIRY_BATCHES = 40;

async function expirePendingOrders({
  now = new Date(),
  batchSize = env.auctionOrderPaymentExpiryBatchSize,
  orderIds = null
} = {}) {
  assertValidRunOptions(now, batchSize, orderIds);

  const baseWhere = {
    status: ORDER_STATUSES.PENDING_PAYMENT,
    paymentExpiresAt: {
      not: null,
      lte: now
    }
  };

  if (orderIds) {
    baseWhere.id = {
      in: [...new Set(orderIds)]
    };
  }

  const result = {
    scanned: 0,
    expired: 0,
    skipped: 0,
    failed: 0
  };
  const seenIds = [];

  for (let batch = 0; batch < MAX_EXPIRY_BATCHES; batch += 1) {
    const where = seenIds.length && !orderIds ? { ...baseWhere, id: { notIn: seenIds } } : baseWhere;
    const orders = await prisma.order.findMany({
      where,
      orderBy: {
        paymentExpiresAt: 'asc'
      },
      take: batchSize,
      select: {
        id: true,
        orderType: true,
        buyerId: true,
        vendorId: true,
        availabilityId: true,
        orderGroupId: true,
        paymentExpiresAt: true
      }
    });
    if (!orders.length) break;
    result.scanned += orders.length;

    for (const order of orders) {
      seenIds.push(order.id);
      try {
        if (await expireOrder(order, now)) {
          result.expired += 1;
        } else {
          result.skipped += 1;
        }
      } catch (error) {
        result.failed += 1;
        await auditLogService.createSafely({
          actorId: null,
          actorRole: 'SYSTEM',
          action: 'AUCTION_ORDER_PAYMENT_EXPIRY_FAILED',
          entityType: 'Order',
          entityId: order.id,
          statusCode: error.statusCode || 500,
          metadata: {
            scheduler: 'auction-order-payment-expiry',
            error: error.message
          }
        });
      }
    }

    if (orderIds || orders.length < batchSize) break;
  }

  return result;
}

async function runOnce() {
  if (running) {
    return;
  }

  running = true;

  try {
    const result = await expirePendingOrders();

    if (result.expired > 0 && env.nodeEnv !== 'test') {
      logger.info('auction_order_payment_expiry_completed', result);
    }
  } catch (error) {
    if (env.nodeEnv !== 'test') {
      logger.error('auction_order_payment_expiry_failed', {
        error: logger.serializeError(error)
      });
    }
  } finally {
    running = false;
  }
}

function startOrderPaymentExpiryScheduler() {
  if (!env.auctionOrderPaymentExpiryEnabled || env.nodeEnv === 'test' || intervalId) {
    return () => {};
  }

  startupTimeoutId = setTimeout(() => {
    startupTimeoutId = null;
    void runOnce();
  }, 5_000);
  startupTimeoutId.unref?.();

  intervalId = setInterval(runOnce, env.auctionOrderPaymentExpiryIntervalMs);
  intervalId.unref?.();

  return stopOrderPaymentExpiryScheduler;
}

function stopOrderPaymentExpiryScheduler() {
  if (startupTimeoutId) {
    clearTimeout(startupTimeoutId);
    startupTimeoutId = null;
  }

  if (intervalId) {
    clearInterval(intervalId);
    intervalId = null;
  }
}

module.exports = {
  expirePendingOrders,
  startOrderPaymentExpiryScheduler,
  stopOrderPaymentExpiryScheduler
};
