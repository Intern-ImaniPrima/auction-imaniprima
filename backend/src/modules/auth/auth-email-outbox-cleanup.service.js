const env = require('../../config/env');
const prisma = require('../../config/prisma');
const { AUTH_EMAIL_OUTBOX_STATUSES } = require('../../constants/auth-email');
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

async function runOnce() {
  if (running) {
    return;
  }

  running = true;

  try {
    const result = await cleanupAuthEmailOutboxEvents();

    if (result.deleted > 0 && env.nodeEnv !== 'test') {
      logger.info('auth_email_outbox_cleanup_completed', result);
    }
  } catch (error) {
    if (env.nodeEnv !== 'test') {
      logger.error('auth_email_outbox_cleanup_failed', {
        error: logger.serializeError(error)
      });
    }
  } finally {
    running = false;
  }
}

function startAuthEmailOutboxCleanupScheduler() {
  if (!env.authEmailOutboxCleanupEnabled || env.nodeEnv === 'test' || intervalId) {
    return () => {};
  }

  startupTimeoutId = setTimeout(() => {
    startupTimeoutId = null;
    void runOnce();
  }, 15_000);
  startupTimeoutId.unref?.();

  intervalId = setInterval(runOnce, env.authEmailOutboxCleanupIntervalMs);
  intervalId.unref?.();

  return stopAuthEmailOutboxCleanupScheduler;
}

function stopAuthEmailOutboxCleanupScheduler() {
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
  cleanupAuthEmailOutboxEvents,
  startAuthEmailOutboxCleanupScheduler,
  stopAuthEmailOutboxCleanupScheduler
};
