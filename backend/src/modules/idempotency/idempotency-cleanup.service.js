const env = require('../../config/env');
const prisma = require('../../config/prisma');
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

function createCutoff(now, retentionHours) {
  if (!(now instanceof Date) || Number.isNaN(now.getTime())) {
    throw new TypeError('now must be a valid Date');
  }

  assertPositiveNumber(retentionHours, 'retentionHours');
  return new Date(now.getTime() - retentionHours * HOUR_IN_MS);
}

async function cleanupExpiredRecords({
  now = new Date(),
  retentionHours = env.idempotencyRetentionHours,
  batchSize = env.idempotencyCleanupBatchSize
} = {}) {
  assertPositiveInteger(batchSize, 'batchSize');

  const cutoff = createCutoff(now, retentionHours);
  const records = await prisma.idempotencyRecord.findMany({
    where: {
      createdAt: {
        lt: cutoff
      }
    },
    orderBy: {
      createdAt: 'asc'
    },
    take: batchSize,
    select: {
      id: true
    }
  });

  if (records.length === 0) {
    return {
      scanned: 0,
      deleted: 0,
      cutoff
    };
  }

  const deletion = await prisma.idempotencyRecord.deleteMany({
    where: {
      id: {
        in: records.map((record) => record.id)
      },
      createdAt: {
        lt: cutoff
      }
    }
  });

  return {
    scanned: records.length,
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
    const result = await cleanupExpiredRecords();

    if (result.deleted > 0 && env.nodeEnv !== 'test') {
      logger.info('idempotency_cleanup_completed', result);
    }
  } catch (error) {
    if (env.nodeEnv !== 'test') {
      logger.error('idempotency_cleanup_failed', {
        error: logger.serializeError(error)
      });
    }
  } finally {
    running = false;
  }
}

function startIdempotencyCleanupScheduler() {
  if (!env.idempotencyCleanupEnabled || env.nodeEnv === 'test' || intervalId) {
    return () => {};
  }

  startupTimeoutId = setTimeout(() => {
    startupTimeoutId = null;
    void runOnce();
  }, 10_000);
  startupTimeoutId.unref?.();

  intervalId = setInterval(runOnce, env.idempotencyCleanupIntervalMs);
  intervalId.unref?.();

  return stopIdempotencyCleanupScheduler;
}

function stopIdempotencyCleanupScheduler() {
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
  cleanupExpiredRecords,
  startIdempotencyCleanupScheduler,
  stopIdempotencyCleanupScheduler
};
