const env = require('../../config/env');
const prisma = require('../../config/prisma');
const { AUTH_EMAIL_OUTBOX_STATUSES } = require('../../constants/auth-email');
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

async function cleanupAuthEmailOutboxEvents({
  now = new Date(),
  retentionHours = env.authEmailOutboxRetentionHours,
  batchSize = env.authEmailOutboxCleanupBatchSize
} = {}) {
  if (!(now instanceof Date) || Number.isNaN(now.getTime())) {
    throw new TypeError('now must be a valid Date');
  }

  assertPositiveNumber(retentionHours, 'retentionHours');
  assertPositiveInteger(batchSize, 'batchSize');

  const cutoff = new Date(now.getTime() - retentionHours * HOUR_IN_MS);
  const events = await prisma.authEmailOutboxEvent.findMany({
    where: {
      OR: [
        {
          status: AUTH_EMAIL_OUTBOX_STATUSES.SENT,
          sentAt: {
            lt: cutoff
          }
        },
        {
          status: AUTH_EMAIL_OUTBOX_STATUSES.FAILED,
          updatedAt: {
            lt: cutoff
          }
        }
      ]
    },
    orderBy: {
      createdAt: 'asc'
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

  const deletion = await prisma.authEmailOutboxEvent.deleteMany({
    where: {
      id: {
        in: events.map((event) => event.id)
      },
      status: {
        in: [AUTH_EMAIL_OUTBOX_STATUSES.SENT, AUTH_EMAIL_OUTBOX_STATUSES.FAILED]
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
  isEnabled: () => env.authEmailOutboxCleanupEnabled,
  getIntervalMs: () => env.authEmailOutboxCleanupIntervalMs,
  startupDelayMs: 15_000,
  errorEvent: 'auth_email_outbox_cleanup_failed',
  run: async () => {
    const result = await cleanupAuthEmailOutboxEvents();

    if (result.deleted > 0 && env.nodeEnv !== 'test') {
      logger.info('auth_email_outbox_cleanup_completed', result);
    }
  }
});

module.exports = {
  cleanupAuthEmailOutboxEvents,
  startAuthEmailOutboxCleanupScheduler: scheduler.start,
  stopAuthEmailOutboxCleanupScheduler: scheduler.stop
};
