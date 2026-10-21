const env = require('../../config/env');
const prisma = require('../../config/prisma');
const { AUCTION_STATUSES, AUCTION_TYPES } = require('../../constants/auctions');
const ROLES = require('../../constants/roles');
const auditLogService = require('../audit-logs/audit-log.service');
const auctionService = require('./auction.service');
const logger = require('../../utils/logger');

const SYSTEM_AUTH = {
  userId: null,
  roles: [ROLES.ADMIN]
};

let intervalId = null;
let running = false;

async function openScheduledReverseAuctions({ batchSize = 25, now = new Date() } = {}) {
  const where = {
    auctionType: AUCTION_TYPES.REVERSE,
    status: AUCTION_STATUSES.SCHEDULED,
    startAt: { lte: now },
    endAt: { gt: now }
  };
  const auctions = await prisma.auction.findMany({
    where,
    orderBy: { startAt: 'asc' },
    take: batchSize,
    select: { id: true }
  });
  const result = { scanned: auctions.length, opened: 0, failed: 0 };
  for (const auction of auctions) {
    try {
      const opened = await prisma.$transaction(async (tx) => {
        // Conditional transition also serializes competing workers and cancellation.
        const updated = await tx.auction.updateMany({
          where: { ...where, id: auction.id },
          data: { status: AUCTION_STATUSES.OPEN }
        });
        if (updated.count !== 1) return false;
        await auditLogService.create(
          {
            actorId: null,
            actorRole: 'SYSTEM',
            action: 'AUCTION_AUTO_OPEN',
            entityType: 'AUCTION',
            entityId: auction.id,
            statusCode: 200,
            metadata: { scheduler: 'reverse-auction-auto-open', openedAt: now.toISOString() }
          },
          tx
        );
        return true;
      });
      if (opened) result.opened += 1;
    } catch (error) {
      result.failed += 1;
      await auditLogService.createSafely({
        actorRole: 'SYSTEM',
        action: 'AUCTION_AUTO_OPEN_FAILED',
        entityType: 'AUCTION',
        entityId: auction.id,
        statusCode: error.statusCode || 500,
        metadata: { scheduler: 'reverse-auction-auto-open', error: error.message }
      });
    }
  }
  return result;
}

async function closeExpiredAuctions({ batchSize = 25, now = new Date() } = {}) {
  const expiredAuctions = await prisma.auction.findMany({
    where: {
      auctionType: AUCTION_TYPES.FORWARD,
      status: {
        in: [AUCTION_STATUSES.SCHEDULED, AUCTION_STATUSES.OPEN]
      },
      endAt: {
        lte: now
      }
    },
    orderBy: {
      endAt: 'asc'
    },
    take: batchSize,
    select: {
      id: true
    }
  });

  const result = {
    scanned: expiredAuctions.length,
    closed: 0,
    failed: 0
  };

  for (const auction of expiredAuctions) {
    try {
      await auctionService.close(auction.id, SYSTEM_AUTH);
      result.closed += 1;

      await auditLogService.createSafely({
        actorId: null,
        actorRole: 'SYSTEM',
        action: 'AUCTION_AUTO_CLOSE',
        entityType: 'AUCTION',
        entityId: auction.id,
        statusCode: 200,
        metadata: {
          scheduler: 'auction-auto-close',
          closedAt: new Date().toISOString()
        }
      });
    } catch (error) {
      result.failed += 1;

      await auditLogService.createSafely({
        actorId: null,
        actorRole: 'SYSTEM',
        action: 'AUCTION_AUTO_CLOSE_FAILED',
        entityType: 'AUCTION',
        entityId: auction.id,
        statusCode: error.statusCode || 500,
        metadata: {
          scheduler: 'auction-auto-close',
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
    const activation = await openScheduledReverseAuctions();
    if (activation.opened > 0 && env.nodeEnv !== 'test') {
      logger.info('reverse_auction_auto_open_completed', activation);
    }
    const result = await closeExpiredAuctions();

    if (result.closed > 0 && env.nodeEnv !== 'test') {
      logger.info('auction_auto_close_completed', result);
    }
  } catch (error) {
    if (env.nodeEnv !== 'test') {
      logger.error('auction_auto_close_failed', {
        error: logger.serializeError(error)
      });
    }
  } finally {
    running = false;
  }
}

function startAuctionAutoCloseScheduler() {
  if (!env.auctionAutoCloseEnabled || env.nodeEnv === 'test' || intervalId) {
    return () => {};
  }

  setTimeout(runOnce, 5_000).unref?.();
  intervalId = setInterval(runOnce, env.auctionAutoCloseIntervalMs);
  intervalId.unref?.();

  return stopAuctionAutoCloseScheduler;
}

function stopAuctionAutoCloseScheduler() {
  if (!intervalId) {
    return;
  }

  clearInterval(intervalId);
  intervalId = null;
}

module.exports = {
  openScheduledReverseAuctions,
  closeExpiredAuctions,
  startAuctionAutoCloseScheduler,
  stopAuctionAutoCloseScheduler
};
