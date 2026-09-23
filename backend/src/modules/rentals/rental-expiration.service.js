const env = require('../../config/env');
const prisma = require('../../config/prisma');
const { AVAILABILITY_STATUSES } = require('../../constants/assets');
const { NOTIFICATION_TYPES } = require('../../constants/notifications');
const { ORDER_TIMELINE_EVENT_TYPES } = require('../../constants/order-timeline');
const { PAYMENT_TARGET_TYPES } = require('../../constants/payments');
const { RENTAL_ORDER_STATUSES } = require('../../constants/rentals');
const auditLogService = require('../audit-logs/audit-log.service');
const notificationService = require('../notifications/notification.service');
const orderTimelineService = require('../order-timeline/order-timeline.service');
const logger = require('../../utils/logger');

let intervalId = null;
let startupTimeoutId = null;
let running = false;

function assertValidRunOptions(now, batchSize, rentalIds) {
  if (!(now instanceof Date) || Number.isNaN(now.getTime())) {
    throw new TypeError('now must be a valid Date');
  }

  if (!Number.isInteger(batchSize) || batchSize <= 0) {
    throw new TypeError('batchSize must be a positive integer');
  }

  if (
    rentalIds !== null &&
    (!Array.isArray(rentalIds) ||
      rentalIds.length === 0 ||
      rentalIds.some((id) => typeof id !== 'string' || !id))
  ) {
    throw new TypeError('rentalIds must be a non-empty array of IDs when provided');
  }
}

async function expireRental(rental, now) {
  return prisma.$transaction(async (tx) => {
    const statusUpdate = await tx.rentalOrder.updateMany({
      where: {
        id: rental.id,
        status: RENTAL_ORDER_STATUSES.PENDING_PAYMENT,
        paymentExpiresAt: {
          lte: now
        }
      },
      data: {
        status: RENTAL_ORDER_STATUSES.CANCELLED,
        cancelledAt: now
      }
    });

    if (statusUpdate.count !== 1) {
      return false;
    }

    const availabilityRelease = await tx.assetAvailability.updateMany({
      where: {
        id: rental.availabilityId,
        status: AVAILABILITY_STATUSES.RESERVED
      },
      data: {
        status: AVAILABILITY_STATUSES.AVAILABLE
      }
    });

    await orderTimelineService.recordStatusChanged(tx, {
      targetType: PAYMENT_TARGET_TYPES.RENTAL_ORDER,
      targetId: rental.id,
      actorId: null,
      eventType: ORDER_TIMELINE_EVENT_TYPES.CANCELLED,
      fromStatus: RENTAL_ORDER_STATUSES.PENDING_PAYMENT,
      toStatus: RENTAL_ORDER_STATUSES.CANCELLED,
      occurredAt: now,
      title: 'Batas pembayaran berakhir',
      message: 'Direct rental dibatalkan otomatis karena melewati batas waktu pembayaran.',
      metadata: {
        reason: 'PAYMENT_EXPIRED',
        paymentExpiresAt: rental.paymentExpiresAt.toISOString(),
        availabilityReleased: availabilityRelease.count === 1
      }
    });

    await notificationService.createManyForUsers(tx, [
      {
        userId: rental.buyerId,
        type: NOTIFICATION_TYPES.RENTAL_CANCELLED,
        title: 'Booking kedaluwarsa',
        message: 'Booking dibatalkan otomatis karena batas waktu pembayaran telah berakhir.',
        referenceType: PAYMENT_TARGET_TYPES.RENTAL_ORDER,
        referenceId: rental.id
      },
      {
        userId: rental.vendorId,
        type: NOTIFICATION_TYPES.RENTAL_CANCELLED,
        title: 'Booking kedaluwarsa',
        message: 'Slot tersedia kembali karena buyer tidak menyelesaikan pembayaran tepat waktu.',
        referenceType: PAYMENT_TARGET_TYPES.RENTAL_ORDER,
        referenceId: rental.id
      }
    ]);

    await auditLogService.createSafely(
      {
        actorId: null,
        actorRole: 'SYSTEM',
        action: 'RENTAL_PAYMENT_EXPIRED',
        entityType: 'RentalOrder',
        entityId: rental.id,
        statusCode: 200,
        metadata: {
          scheduler: 'rental-payment-expiry',
          paymentExpiresAt: rental.paymentExpiresAt.toISOString(),
          expiredAt: now.toISOString(),
          availabilityId: rental.availabilityId,
          availabilityReleased: availabilityRelease.count === 1
        }
      },
      tx
    );

    return true;
  });
}

async function expirePendingRentals({
  now = new Date(),
  batchSize = env.rentalPaymentExpiryBatchSize,
  rentalIds = null
} = {}) {
  assertValidRunOptions(now, batchSize, rentalIds);

  const where = {
    status: RENTAL_ORDER_STATUSES.PENDING_PAYMENT,
    paymentExpiresAt: {
      not: null,
      lte: now
    }
  };

  if (rentalIds) {
    where.id = {
      in: [...new Set(rentalIds)]
    };
  }

  const rentals = await prisma.rentalOrder.findMany({
    where,
    orderBy: {
      paymentExpiresAt: 'asc'
    },
    take: batchSize,
    select: {
      id: true,
      buyerId: true,
      vendorId: true,
      availabilityId: true,
      paymentExpiresAt: true
    }
  });

  const result = {
    scanned: rentals.length,
    expired: 0,
    skipped: 0,
    failed: 0
  };

  for (const rental of rentals) {
    try {
      if (await expireRental(rental, now)) {
        result.expired += 1;
      } else {
        result.skipped += 1;
      }
    } catch (error) {
      result.failed += 1;
      await auditLogService.createSafely({
        actorId: null,
        actorRole: 'SYSTEM',
        action: 'RENTAL_PAYMENT_EXPIRY_FAILED',
        entityType: 'RentalOrder',
        entityId: rental.id,
        statusCode: error.statusCode || 500,
        metadata: {
          scheduler: 'rental-payment-expiry',
          error: error.message
        }
      });
    }
  }

  return result;
}

async function runOnce() {
  if (running) {
    return;
  }

  running = true;

  try {
    const result = await expirePendingRentals();

    if (result.expired > 0 && env.nodeEnv !== 'test') {
      logger.info('rental_payment_expiry_completed', result);
    }
  } catch (error) {
    if (env.nodeEnv !== 'test') {
      logger.error('rental_payment_expiry_failed', {
        error: logger.serializeError(error)
      });
    }
  } finally {
    running = false;
  }
}

function startRentalPaymentExpiryScheduler() {
  if (!env.rentalPaymentExpiryEnabled || env.nodeEnv === 'test' || intervalId) {
    return () => {};
  }

  startupTimeoutId = setTimeout(() => {
    startupTimeoutId = null;
    void runOnce();
  }, 5_000);
  startupTimeoutId.unref?.();

  intervalId = setInterval(runOnce, env.rentalPaymentExpiryIntervalMs);
  intervalId.unref?.();

  return stopRentalPaymentExpiryScheduler;
}

function stopRentalPaymentExpiryScheduler() {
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
  expirePendingRentals,
  startRentalPaymentExpiryScheduler,
  stopRentalPaymentExpiryScheduler
};
