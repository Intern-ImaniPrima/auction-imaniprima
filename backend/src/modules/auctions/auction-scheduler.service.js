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

const MAX_SCHEDULER_BATCHES = 40;

async function openScheduledAuctionsByType(auctionType, { batchSize = 25, now = new Date() } = {}) {
  const baseWhere = {
    auctionType,
    status: AUCTION_STATUSES.SCHEDULED,
    startAt: { lte: now },
    endAt: { gt: now }
  };
  const result = { scanned: 0, opened: 0, failed: 0 };
  const seenIds = [];

  for (let batch = 0; batch < MAX_SCHEDULER_BATCHES; batch += 1) {
    const where = seenIds.length ? { ...baseWhere, id: { notIn: seenIds } } : baseWhere;
    const auctions = await prisma.auction.findMany({
      where,
      orderBy: { startAt: 'asc' },
      take: batchSize,
      select: { id: true }
    });
    if (!auctions.length) break;
    result.scanned += auctions.length;
    for (const auction of auctions) {
      seenIds.push(auction.id);
      try {
        const opened = await prisma.$transaction(async (tx) => {
          // Conditional transition also serializes competing workers and cancellation.
          const updated = await tx.auction.updateMany({
            where: { ...baseWhere, id: auction.id },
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
              metadata: {
                scheduler:
                  auctionType === AUCTION_TYPES.REVERSE
                    ? 'reverse-auction-auto-open'
                    : 'forward-auction-auto-open',
                openedAt: now.toISOString()
              }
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
          metadata: {
            scheduler:
              auctionType === AUCTION_TYPES.REVERSE
                ? 'reverse-auction-auto-open'
                : 'forward-auction-auto-open',
            error: error.message
          }
        });
      }
    }
    if (auctions.length < batchSize) break;
  }
  return result;
}

async function openScheduledReverseAuctions(options = {}) {
  return openScheduledAuctionsByType(AUCTION_TYPES.REVERSE, options);
}

async function openScheduledForwardAuctions(options = {}) {
  return openScheduledAuctionsByType(AUCTION_TYPES.FORWARD, options);
}

async function closeExpiredAuctions({ batchSize = 25, now = new Date() } = {}) {
  const baseWhere = {
    auctionType: AUCTION_TYPES.FORWARD,
    status: {
      in: [AUCTION_STATUSES.SCHEDULED, AUCTION_STATUSES.OPEN]
    },
    endAt: {
      lte: now
    }
  };
  const result = {
    scanned: 0,
    closed: 0,
    failed: 0
  };
  const seenIds = [];

  for (let batch = 0; batch < MAX_SCHEDULER_BATCHES; batch += 1) {
    const expiredAuctions = await prisma.auction.findMany({
      where: seenIds.length ? { ...baseWhere, id: { notIn: seenIds } } : baseWhere,
      orderBy: {
        endAt: 'asc'
      },
      take: batchSize,
      select: {
        id: true
      }
    });
    if (!expiredAuctions.length) break;
    result.scanned += expiredAuctions.length;

    for (const auction of expiredAuctions) {
      seenIds.push(auction.id);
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

    if (expiredAuctions.length < batchSize) break;
  }

  return result;
}

// Reverse auctions whose bidding has ended or whose requested service start has passed are
// candidates; the service decides under the auction lock whether anything is still awardable.
async function closeExpiredReverseAuctions({ batchSize = 25, now = new Date() } = {}) {
  const result = { scanned: 0, closedNoBids: 0, expired: 0, skipped: 0, failed: 0 };
  let lastCandidate = null;
  // Awardable auctions remain OPEN, so keyset-scan past them without Prisma cursor/skip:1 dropping rows when the last item closes.
  for (let batch = 0; batch < MAX_SCHEDULER_BATCHES; batch += 1) {
    const candidates = await prisma.auction.findMany({
      where: {
        auctionType: AUCTION_TYPES.REVERSE,
        status: { in: [AUCTION_STATUSES.SCHEDULED, AUCTION_STATUSES.OPEN] },
        OR: [{ endAt: { lte: now } }, { serviceRequest: { is: { startAt: { lte: now } } } }],
        ...(lastCandidate
          ? {
              AND: [
                {
                  OR: [
                    { endAt: { gt: lastCandidate.endAt } },
                    { endAt: lastCandidate.endAt, id: { gt: lastCandidate.id } }
                  ]
                }
              ]
            }
          : {})
      },
      orderBy: [{ endAt: 'asc' }, { id: 'asc' }],
      take: batchSize,
      select: { id: true, endAt: true }
    });
    if (!candidates.length) break;
    result.scanned += candidates.length;

    for (const candidate of candidates) {
      try {
        const outcome = await auctionService.expireUnawardableReverseAuction(candidate.id, now);
        if (outcome.action === 'no_bids') {
          await auctionService.close(candidate.id, SYSTEM_AUTH);
          result.closedNoBids += 1;
        } else if (outcome.action === 'expired') {
          result.expired += 1;
        } else {
          result.skipped += 1;
          continue;
        }
        await auditLogService.createSafely({
          actorId: null,
          actorRole: 'SYSTEM',
          action:
            outcome.action === 'no_bids'
              ? 'REVERSE_AUCTION_AUTO_CLOSE_NO_BIDS'
              : 'REVERSE_AUCTION_AUTO_EXPIRE_UNAWARDED',
          entityType: 'AUCTION',
          entityId: candidate.id,
          statusCode: 200,
          metadata: {
            scheduler: 'reverse-auction-auto-close',
            rejectedBids: outcome.rejectedBids || 0,
            closedAt: now.toISOString()
          }
        });
      } catch (error) {
        result.failed += 1;
        await auditLogService.createSafely({
          actorId: null,
          actorRole: 'SYSTEM',
          action: 'REVERSE_AUCTION_AUTO_CLOSE_FAILED',
          entityType: 'AUCTION',
          entityId: candidate.id,
          statusCode: error.statusCode || 500,
          metadata: { scheduler: 'reverse-auction-auto-close', error: error.message }
        });
      }
    }
    if (candidates.length < batchSize) break;
    lastCandidate = candidates[candidates.length - 1];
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
    await openScheduledForwardAuctions();
    const result = await closeExpiredAuctions();

    if (result.closed > 0 && env.nodeEnv !== 'test') {
      logger.info('auction_auto_close_completed', result);
    }
    const reverse = await closeExpiredReverseAuctions();
    if ((reverse.closedNoBids > 0 || reverse.expired > 0) && env.nodeEnv !== 'test') {
      logger.info('reverse_auction_auto_close_completed', reverse);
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
  closeExpiredReverseAuctions,
  startAuctionAutoCloseScheduler,
  stopAuctionAutoCloseScheduler
};
