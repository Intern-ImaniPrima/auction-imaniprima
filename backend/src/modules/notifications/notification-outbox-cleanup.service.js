const env = require('../../config/env');
const prisma = require('../../config/prisma');
const { NOTIFICATION_OUTBOX_STATUSES } = require('../../constants/notifications');
const logger = require('../../utils/logger');

const HOUR_IN_MS = 60 * 60 * 1000;

let intervalId = null;
let startupTimeoutId = null;
let running = false;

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

async function runOnce() {
  if (running) {
    return;
  }

  running = true;

  try {
    const result = await cleanupPublishedOutboxEvents();

    if (result.deleted > 0 && env.nodeEnv !== 'test') {
      logger.info('notification_outbox_cleanup_completed', result);
    }
  } catch (error) {
    if (env.nodeEnv !== 'test') {
      logger.error('notification_outbox_cleanup_failed', {
        error: logger.serializeError(error)
      });
    }
  } finally {
    running = false;
  }
}

function startNotificationOutboxCleanupScheduler() {
  if (!env.notificationOutboxCleanupEnabled || env.nodeEnv === 'test' || intervalId) {
    return () => {};
  }

  startupTimeoutId = setTimeout(() => {
    startupTimeoutId = null;
    void runOnce();
  }, 15_000);
  startupTimeoutId.unref?.();

  intervalId = setInterval(runOnce, env.notificationOutboxCleanupIntervalMs);
  intervalId.unref?.();

  return stopNotificationOutboxCleanupScheduler;
}

function stopNotificationOutboxCleanupScheduler() {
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
  cleanupPublishedOutboxEvents,
  startNotificationOutboxCleanupScheduler,
  stopNotificationOutboxCleanupScheduler
};
