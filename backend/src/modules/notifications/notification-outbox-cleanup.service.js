const env = require('../../config/env');
const prisma = require('../../config/prisma');
const { NOTIFICATION_OUTBOX_STATUSES } = require('../../constants/notifications');
const logger = require('../../utils/logger');
const { createPeriodicWorker } = require('../../utils/periodic-worker');

const HOUR_IN_MS = 60 * 60 * 1000;

function assertPositiveNumber(value, name) {
  if (!Number.isFinite(value) || value <= 0) {
    throw new TypeError(`${name} must be a positive number`);
  }
}

function assertPositiveInteger(value, name) {
  if (!Number.isInteger(value) || value <= 0) {
    throw new TypeError(`${name} must be a positive integer`);
  }
}

function assertEventIds(eventIds) {
  if (
    eventIds !== null &&
    (!Array.isArray(eventIds) ||
      eventIds.length === 0 ||
      eventIds.some((id) => typeof id !== 'string' || !id))
  ) {
    throw new TypeError('eventIds must be a non-empty array of IDs when provided');
  }
}

async function cleanupPublishedOutboxEvents({
  now = new Date(),
  retentionHours = env.notificationOutboxRetentionHours,
  batchSize = env.notificationOutboxCleanupBatchSize,
  eventIds = null
} = {}) {
  if (!(now instanceof Date) || Number.isNaN(now.getTime())) {
    throw new TypeError('now must be a valid Date');
  }

  assertPositiveNumber(retentionHours, 'retentionHours');
  assertPositiveInteger(batchSize, 'batchSize');
  assertEventIds(eventIds);

  const cutoff = new Date(now.getTime() - retentionHours * HOUR_IN_MS);
  const where = {
    status: NOTIFICATION_OUTBOX_STATUSES.PUBLISHED,
    publishedAt: {
      lt: cutoff
    }
  };

  if (eventIds) {
    where.id = {
      in: [...new Set(eventIds)]
    };
  }

  const events = await prisma.notificationOutboxEvent.findMany({
    where,
    orderBy: {
      publishedAt: 'asc'
    },
    take: batchSize,
    select: {
      id: true
    }
  });

  if (events.length === 0) {
    return {
      scanned: 0,
      deleted: 0,
      cutoff
    };
  }

  const deletion = await prisma.notificationOutboxEvent.deleteMany({
    where: {
      id: {
        in: events.map((event) => event.id)
      },
      status: NOTIFICATION_OUTBOX_STATUSES.PUBLISHED,
      publishedAt: {
        lt: cutoff
      }
    }
  });

  return {
    scanned: events.length,
    deleted: deletion.count,
    cutoff
  };
}

const scheduler = createPeriodicWorker({
  isEnabled: () => env.notificationOutboxCleanupEnabled,
  getIntervalMs: () => env.notificationOutboxCleanupIntervalMs,
  startupDelayMs: 15_000,
  errorEvent: 'notification_outbox_cleanup_failed',
  run: async () => {
    const result = await cleanupPublishedOutboxEvents();

    if (result.deleted > 0 && env.nodeEnv !== 'test') {
      logger.info('notification_outbox_cleanup_completed', result);
    }
  }
});

module.exports = {
  cleanupPublishedOutboxEvents,
  startNotificationOutboxCleanupScheduler: scheduler.start,
  stopNotificationOutboxCleanupScheduler: scheduler.stop
};
