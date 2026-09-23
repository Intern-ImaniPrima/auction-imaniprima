const env = require('../../config/env');
const prisma = require('../../config/prisma');
const { NOTIFICATION_OUTBOX_STATUSES } = require('../../constants/notifications');
const { emitNotificationCreated } = require('../../realtime/socket');
const logger = require('../../utils/logger');

const MAX_RETRY_DELAY_MS = 60 * 60 * 1000;

let intervalId = null;
let startupTimeoutId = null;
let running = false;

function assertPositiveInteger(value, name) {
  if (!Number.isInteger(value) || value <= 0) {
    throw new TypeError(`${name} must be a positive integer`);
  }
}

function assertRunOptions({ now, batchSize, leaseMs, retryDelayMs, maxAttempts, eventIds }) {
  if (!(now instanceof Date) || Number.isNaN(now.getTime())) {
    throw new TypeError('now must be a valid Date');
  }

  assertPositiveInteger(batchSize, 'batchSize');
  assertPositiveInteger(leaseMs, 'leaseMs');
  assertPositiveInteger(retryDelayMs, 'retryDelayMs');
  assertPositiveInteger(maxAttempts, 'maxAttempts');

  if (
    eventIds !== null &&
    (!Array.isArray(eventIds) ||
      eventIds.length === 0 ||
      eventIds.some((id) => typeof id !== 'string' || !id))
  ) {
    throw new TypeError('eventIds must be a non-empty array of IDs when provided');
  }
}

function eventIdFilter(eventIds) {
  if (!eventIds) {
    return {};
  }

  return {
    id: {
      in: [...new Set(eventIds)]
    }
  };
}

function normalizeError(error) {
  const message = error instanceof Error ? error.message : String(error);
  return message.slice(0, 1000);
}

function calculateRetryAt(now, retryDelayMs, attemptCount) {
  const multiplier = 2 ** Math.max(0, attemptCount - 1);
  const delayMs = Math.min(retryDelayMs * multiplier, MAX_RETRY_DELAY_MS);
  return new Date(now.getTime() + delayMs);
}

async function recoverStaleClaims({ now, leaseMs, maxAttempts, eventIds }) {
  const staleBefore = new Date(now.getTime() - leaseMs);
  const scope = eventIdFilter(eventIds);
  const staleLock = {
    OR: [
      {
        lockedAt: null
      },
      {
        lockedAt: {
          lte: staleBefore
        }
      }
    ]
  };

  const [deadLetteredClaims, recoveredClaims, exhaustedPending] = await prisma.$transaction([
    prisma.notificationOutboxEvent.updateMany({
      where: {
        ...scope,
        status: NOTIFICATION_OUTBOX_STATUSES.PROCESSING,
        attemptCount: {
          gte: maxAttempts
        },
        ...staleLock
      },
      data: {
        status: NOTIFICATION_OUTBOX_STATUSES.FAILED,
        lockedAt: null,
        lastError: 'Publisher lease expired after the maximum number of attempts'
      }
    }),
    prisma.notificationOutboxEvent.updateMany({
      where: {
        ...scope,
        status: NOTIFICATION_OUTBOX_STATUSES.PROCESSING,
        attemptCount: {
          lt: maxAttempts
        },
        ...staleLock
      },
      data: {
        status: NOTIFICATION_OUTBOX_STATUSES.PENDING,
        availableAt: now,
        lockedAt: null,
        lastError: 'Publisher lease expired before completion'
      }
    }),
    prisma.notificationOutboxEvent.updateMany({
      where: {
        ...scope,
        status: NOTIFICATION_OUTBOX_STATUSES.PENDING,
        attemptCount: {
          gte: maxAttempts
        }
      },
      data: {
        status: NOTIFICATION_OUTBOX_STATUSES.FAILED,
        lockedAt: null,
        lastError: 'Maximum publisher attempts reached'
      }
    })
  ]);

  return {
    recovered: recoveredClaims.count,
    failed: deadLetteredClaims.count + exhaustedPending.count
  };
}

async function claimEvent(candidate, now, maxAttempts) {
  const claim = await prisma.notificationOutboxEvent.updateMany({
    where: {
      id: candidate.id,
      status: NOTIFICATION_OUTBOX_STATUSES.PENDING,
      attemptCount: {
        lt: maxAttempts
      },
      availableAt: {
        lte: now
      }
    },
    data: {
      status: NOTIFICATION_OUTBOX_STATUSES.PROCESSING,
      attemptCount: {
        increment: 1
      },
      lockedAt: now,
      lastError: null
    }
  });

  if (claim.count !== 1) {
    return null;
  }

  return prisma.notificationOutboxEvent.findUnique({
    where: {
      id: candidate.id
    },
    include: {
      notification: true
    }
  });
}

async function markPublished(event, now) {
  if (!event?.notification) {
    throw new Error('Notification outbox payload is unavailable');
  }

  if (!emitNotificationCreated(event.notification)) {
    throw new Error('Realtime server is not initialized');
  }

  const publication = await prisma.notificationOutboxEvent.updateMany({
    where: {
      id: event.id,
      status: NOTIFICATION_OUTBOX_STATUSES.PROCESSING,
      lockedAt: event.lockedAt
    },
    data: {
      status: NOTIFICATION_OUTBOX_STATUSES.PUBLISHED,
      lockedAt: null,
      publishedAt: now,
      lastError: null
    }
  });

  if (publication.count !== 1) {
    throw new Error('Notification outbox claim is no longer active');
  }
}

async function releaseFailedClaim(event, error, now, retryDelayMs, maxAttempts) {
  const exhausted = event.attemptCount >= maxAttempts;
  const release = await prisma.notificationOutboxEvent.updateMany({
    where: {
      id: event.id,
      status: NOTIFICATION_OUTBOX_STATUSES.PROCESSING,
      lockedAt: event.lockedAt
    },
    data: {
      status: exhausted ? NOTIFICATION_OUTBOX_STATUSES.FAILED : NOTIFICATION_OUTBOX_STATUSES.PENDING,
      availableAt: exhausted ? event.availableAt : calculateRetryAt(now, retryDelayMs, event.attemptCount),
      lockedAt: null,
      lastError: normalizeError(error)
    }
  });

  return {
    updated: release.count === 1,
    exhausted
  };
}

async function publishPendingNotifications({
  now = new Date(),
  batchSize = env.notificationOutboxPublisherBatchSize,
  leaseMs = env.notificationOutboxLeaseMs,
  retryDelayMs = env.notificationOutboxRetryDelayMs,
  maxAttempts = env.notificationOutboxMaxAttempts,
  eventIds = null
} = {}) {
  assertRunOptions({ now, batchSize, leaseMs, retryDelayMs, maxAttempts, eventIds });

  const recovery = await recoverStaleClaims({ now, leaseMs, maxAttempts, eventIds });
  const candidates = await prisma.notificationOutboxEvent.findMany({
    where: {
      ...eventIdFilter(eventIds),
      status: NOTIFICATION_OUTBOX_STATUSES.PENDING,
      attemptCount: {
        lt: maxAttempts
      },
      availableAt: {
        lte: now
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

  const result = {
    scanned: candidates.length,
    claimed: 0,
    published: 0,
    retried: 0,
    failed: recovery.failed,
    skipped: 0,
    recovered: recovery.recovered
  };

  for (const candidate of candidates) {
    const event = await claimEvent(candidate, now, maxAttempts);

    if (!event) {
      result.skipped += 1;
      continue;
    }

    result.claimed += 1;

    try {
      await markPublished(event, now);
      result.published += 1;
    } catch (error) {
      const release = await releaseFailedClaim(event, error, now, retryDelayMs, maxAttempts);

      if (!release.updated) {
        result.skipped += 1;
      } else if (release.exhausted) {
        result.failed += 1;
      } else {
        result.retried += 1;
      }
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
    const result = await publishPendingNotifications();

    if ((result.published > 0 || result.retried > 0 || result.failed > 0) && env.nodeEnv !== 'test') {
      logger.info('notification_outbox_publish_completed', result);
    }
  } catch (error) {
    if (env.nodeEnv !== 'test') {
      logger.error('notification_outbox_publish_failed', {
        error: logger.serializeError(error)
      });
    }
  } finally {
    running = false;
  }
}

function startNotificationOutboxPublisher() {
  if (!env.notificationOutboxPublisherEnabled || env.nodeEnv === 'test' || intervalId) {
    return () => {};
  }

  startupTimeoutId = setTimeout(() => {
    startupTimeoutId = null;
    void runOnce();
  }, 1000);
  startupTimeoutId.unref?.();

  intervalId = setInterval(runOnce, env.notificationOutboxPublisherIntervalMs);
  intervalId.unref?.();

  return stopNotificationOutboxPublisher;
}

function stopNotificationOutboxPublisher() {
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
  publishPendingNotifications,
  startNotificationOutboxPublisher,
  stopNotificationOutboxPublisher
};
