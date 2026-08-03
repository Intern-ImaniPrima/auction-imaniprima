const crypto = require('crypto');

const env = require('../../config/env');
const prisma = require('../../config/prisma');
const {
  AUTH_EMAIL_OUTBOX_STATUSES,
  AUTH_EMAIL_PURPOSES
} = require('../../constants/auth-email');
const logger = require('../../utils/logger');
const { decryptToken, encryptToken } = require('./auth-email-outbox-crypto');
const authEmailService = require('./auth-email.service');

let intervalId = null;
let startupTimeoutId = null;
let running = false;

function assertPositiveInteger(value, name) {
  if (!Number.isInteger(value) || value <= 0) {
    throw new TypeError(`${name} must be a positive integer`);
  }
}

function assertRunOptions({
  now,
  batchSize,
  leaseMs,
  retryDelayMs,
  maxRetryDelayMs,
  maxAttempts,
  eventIds
}) {
  if (!(now instanceof Date) || Number.isNaN(now.getTime())) {
    throw new TypeError('now must be a valid Date');
  }

  assertPositiveInteger(batchSize, 'batchSize');
  assertPositiveInteger(leaseMs, 'leaseMs');
  assertPositiveInteger(retryDelayMs, 'retryDelayMs');
  assertPositiveInteger(maxRetryDelayMs, 'maxRetryDelayMs');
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

function assertEnqueuePayload({ user, token, tokenHash, expiresAt }) {
  if (!user?.id || !user.email || !user.name) {
    throw new TypeError('An active user snapshot is required to enqueue auth email');
  }

  if (typeof token !== 'string' || token.length < 32) {
    throw new TypeError('Auth email token must contain at least 32 characters');
  }

  if (typeof tokenHash !== 'string' || !tokenHash) {
    throw new TypeError('Auth email token hash is required');
  }

  if (!(expiresAt instanceof Date) || Number.isNaN(expiresAt.getTime())) {
    throw new TypeError('Auth email token expiration must be a valid Date');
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

function calculateRetryAt(now, retryDelayMs, maxRetryDelayMs, attemptCount) {
  const multiplier = 2 ** Math.max(0, attemptCount - 1);
  const delayMs = Math.min(retryDelayMs * multiplier, maxRetryDelayMs);
  return new Date(now.getTime() + delayMs);
}

async function enqueueEmailVerification({ user, token, tokenHash, expiresAt }) {
  assertEnqueuePayload({ user, token, tokenHash, expiresAt });
  const encryptedToken = encryptToken(token);

  return prisma.$transaction(async (tx) => {
    const tokenRecord = await tx.emailVerificationToken.create({
      data: {
        userId: user.id,
        tokenHash,
        expiresAt
      }
    });
    const event = await tx.authEmailOutboxEvent.create({
      data: {
        userId: user.id,
        purpose: AUTH_EMAIL_PURPOSES.EMAIL_VERIFICATION,
        recipientEmail: user.email,
        recipientName: user.name,
        encryptedToken,
        expiresAt,
        emailVerificationTokenId: tokenRecord.id
      }
    });

    return {
      tokenId: tokenRecord.id,
      eventId: event.id,
      status: event.status
    };
  });
}

async function enqueuePasswordReset({ user, token, tokenHash, expiresAt }) {
  assertEnqueuePayload({ user, token, tokenHash, expiresAt });
  const encryptedToken = encryptToken(token);

  return prisma.$transaction(async (tx) => {
    const tokenRecord = await tx.passwordResetToken.create({
      data: {
        userId: user.id,
        tokenHash,
        expiresAt
      }
    });
    const event = await tx.authEmailOutboxEvent.create({
      data: {
        userId: user.id,
        purpose: AUTH_EMAIL_PURPOSES.PASSWORD_RESET,
        recipientEmail: user.email,
        recipientName: user.name,
        encryptedToken,
        expiresAt,
        passwordResetTokenId: tokenRecord.id
      }
    });

    return {
      tokenId: tokenRecord.id,
      eventId: event.id,
      status: event.status
    };
  });
}

async function recoverStaleClaims({ now, leaseMs, eventIds }) {
  const staleBefore = new Date(now.getTime() - leaseMs);
  const recovery = await prisma.authEmailOutboxEvent.updateMany({
    where: {
      ...eventIdFilter(eventIds),
      status: AUTH_EMAIL_OUTBOX_STATUSES.PROCESSING,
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
    },
    data: {
      status: AUTH_EMAIL_OUTBOX_STATUSES.PENDING,
      availableAt: now,
      lockedAt: null,
      lockToken: null,
      lastError: 'Publisher lease expired before completion'
    }
  });

  return recovery.count;
}

async function invalidateEventToken(tx, event, now) {
  if (
    event.purpose === AUTH_EMAIL_PURPOSES.EMAIL_VERIFICATION &&
    event.emailVerificationTokenId
  ) {
    await tx.emailVerificationToken.updateMany({
      where: {
        id: event.emailVerificationTokenId,
        consumedAt: null
      },
      data: {
        consumedAt: now
      }
    });
    return;
  }

  if (event.purpose === AUTH_EMAIL_PURPOSES.PASSWORD_RESET && event.passwordResetTokenId) {
    await tx.passwordResetToken.updateMany({
      where: {
        id: event.passwordResetTokenId,
        consumedAt: null
      },
      data: {
        consumedAt: now
      }
    });
  }
}

async function failPendingEvent(event, reason, now) {
  return prisma.$transaction(async (tx) => {
    const failure = await tx.authEmailOutboxEvent.updateMany({
      where: {
        id: event.id,
        status: AUTH_EMAIL_OUTBOX_STATUSES.PENDING
      },
      data: {
        status: AUTH_EMAIL_OUTBOX_STATUSES.FAILED,
        lockedAt: null,
        lockToken: null,
        lastError: reason
      }
    });

    if (failure.count === 1) {
      await invalidateEventToken(tx, event, now);
    }

    return failure.count === 1;
  });
}

async function deadLetterUnusablePending({ now, maxAttempts, batchSize, eventIds }) {
  const events = await prisma.authEmailOutboxEvent.findMany({
    where: {
      ...eventIdFilter(eventIds),
      status: AUTH_EMAIL_OUTBOX_STATUSES.PENDING,
      OR: [
        {
          attemptCount: {
            gte: maxAttempts
          }
        },
        {
          expiresAt: {
            lte: now
          }
        }
      ]
    },
    orderBy: {
      createdAt: 'asc'
    },
    take: batchSize,
    select: {
      id: true,
      purpose: true,
      attemptCount: true,
      expiresAt: true,
      emailVerificationTokenId: true,
      passwordResetTokenId: true
    }
  });
  let failed = 0;

  for (const event of events) {
    const reason =
      event.expiresAt <= now
        ? 'Auth email token expired before delivery'
        : 'Maximum auth email delivery attempts reached';

    if (await failPendingEvent(event, reason, now)) {
      failed += 1;
    }
  }

  return failed;
}

async function claimEvent(candidate, now, maxAttempts) {
  const lockToken = crypto.randomUUID();
  const claim = await prisma.authEmailOutboxEvent.updateMany({
    where: {
      id: candidate.id,
      status: AUTH_EMAIL_OUTBOX_STATUSES.PENDING,
      attemptCount: {
        lt: maxAttempts
      },
      availableAt: {
        lte: now
      },
      expiresAt: {
        gt: now
      }
    },
    data: {
      status: AUTH_EMAIL_OUTBOX_STATUSES.PROCESSING,
      attemptCount: {
        increment: 1
      },
      lockedAt: now,
      lockToken,
      lastError: null
    }
  });

  if (claim.count !== 1) {
    return null;
  }

  return prisma.authEmailOutboxEvent.findUnique({
    where: {
      id: candidate.id
    },
    include: {
      emailVerificationToken: true,
      passwordResetToken: true
    }
  });
}

function permanentDeliveryError(message, code) {
  const error = new Error(message);
  error.code = code;
  error.permanent = true;
  return error;
}

function getUsableTokenRecord(event, now) {
  let tokenRecord;

  if (event.purpose === AUTH_EMAIL_PURPOSES.EMAIL_VERIFICATION) {
    tokenRecord = event.emailVerificationToken;
  } else if (event.purpose === AUTH_EMAIL_PURPOSES.PASSWORD_RESET) {
    tokenRecord = event.passwordResetToken;
  } else {
    throw permanentDeliveryError(
      'Auth email purpose is unsupported',
      'AUTH_EMAIL_OUTBOX_PURPOSE_INVALID'
    );
  }

  if (!tokenRecord || tokenRecord.consumedAt || tokenRecord.expiresAt <= now) {
    throw permanentDeliveryError(
      'Auth email token is no longer usable',
      'AUTH_EMAIL_OUTBOX_TOKEN_UNAVAILABLE'
    );
  }

  return tokenRecord;
}

async function deliverClaimedEvent(event, now) {
  getUsableTokenRecord(event, now);

  let token;

  try {
    token = decryptToken(event.encryptedToken);
  } catch {
    throw permanentDeliveryError(
      'Auth email token payload cannot be decrypted',
      'AUTH_EMAIL_OUTBOX_TOKEN_INVALID'
    );
  }

  const payload = {
    to: event.recipientEmail,
    name: event.recipientName,
    token,
    expiresAt: event.expiresAt,
    outboxEventId: event.id
  };

  if (event.purpose === AUTH_EMAIL_PURPOSES.EMAIL_VERIFICATION) {
    return authEmailService.sendEmailVerification(payload);
  }

  return authEmailService.sendPasswordReset(payload);
}

async function markSent(event, delivery, now) {
  const sent = await prisma.authEmailOutboxEvent.updateMany({
    where: {
      id: event.id,
      status: AUTH_EMAIL_OUTBOX_STATUSES.PROCESSING,
      lockToken: event.lockToken
    },
    data: {
      status: AUTH_EMAIL_OUTBOX_STATUSES.SENT,
      lockedAt: null,
      lockToken: null,
      sentAt: now,
      messageId: delivery.messageId,
      lastError: null
    }
  });

  if (sent.count !== 1) {
    throw new Error('Auth email outbox claim is no longer active');
  }
}

function isPermanentDeliveryError(error) {
  return (
    error?.permanent === true ||
    error?.code === 'AUTH_EMAIL_CONFIGURATION_INVALID' ||
    (Number.isInteger(error?.responseCode) && error.responseCode >= 500)
  );
}

async function failClaimAndInvalidate(event, error, now) {
  return prisma.$transaction(async (tx) => {
    const failure = await tx.authEmailOutboxEvent.updateMany({
      where: {
        id: event.id,
        status: AUTH_EMAIL_OUTBOX_STATUSES.PROCESSING,
        lockToken: event.lockToken
      },
      data: {
        status: AUTH_EMAIL_OUTBOX_STATUSES.FAILED,
        lockedAt: null,
        lockToken: null,
        lastError: normalizeError(error)
      }
    });

    if (failure.count === 1) {
      await invalidateEventToken(tx, event, now);
    }

    return failure.count === 1;
  });
}

async function releaseFailedClaim(
  event,
  error,
  now,
  retryDelayMs,
  maxRetryDelayMs,
  maxAttempts
) {
  const exhausted = event.attemptCount >= maxAttempts;
  const permanent = isPermanentDeliveryError(error);

  if (exhausted || permanent) {
    return {
      updated: await failClaimAndInvalidate(event, error, now),
      exhausted: true
    };
  }

  const release = await prisma.authEmailOutboxEvent.updateMany({
    where: {
      id: event.id,
      status: AUTH_EMAIL_OUTBOX_STATUSES.PROCESSING,
      lockToken: event.lockToken
    },
    data: {
      status: AUTH_EMAIL_OUTBOX_STATUSES.PENDING,
      availableAt: calculateRetryAt(
        now,
        retryDelayMs,
        maxRetryDelayMs,
        event.attemptCount
      ),
      lockedAt: null,
      lockToken: null,
      lastError: normalizeError(error)
    }
  });

  return {
    updated: release.count === 1,
    exhausted: false
  };
}

async function publishPendingAuthEmails({
  now = new Date(),
  batchSize = env.authEmailOutboxPublisherBatchSize,
  leaseMs = env.authEmailOutboxLeaseMs,
  retryDelayMs = env.authEmailOutboxRetryDelayMs,
  maxRetryDelayMs = env.authEmailOutboxMaxRetryDelayMs,
  maxAttempts = env.authEmailOutboxMaxAttempts,
  eventIds = null
} = {}) {
  assertRunOptions({
    now,
    batchSize,
    leaseMs,
    retryDelayMs,
    maxRetryDelayMs,
    maxAttempts,
    eventIds
  });

  const recovered = await recoverStaleClaims({ now, leaseMs, eventIds });
  const failedBeforeScan = await deadLetterUnusablePending({
    now,
    maxAttempts,
    batchSize,
    eventIds
  });
  const candidates = await prisma.authEmailOutboxEvent.findMany({
    where: {
      ...eventIdFilter(eventIds),
      status: AUTH_EMAIL_OUTBOX_STATUSES.PENDING,
      attemptCount: {
        lt: maxAttempts
      },
      availableAt: {
        lte: now
      },
      expiresAt: {
        gt: now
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
    sent: 0,
    retried: 0,
    failed: failedBeforeScan,
    skipped: 0,
    recovered
  };

  for (const candidate of candidates) {
    const event = await claimEvent(candidate, now, maxAttempts);

    if (!event) {
      result.skipped += 1;
      continue;
    }

    result.claimed += 1;

    try {
      const delivery = await deliverClaimedEvent(event, now);
      await markSent(event, delivery, new Date());
      result.sent += 1;
    } catch (error) {
      const release = await releaseFailedClaim(
        event,
        error,
        new Date(),
        retryDelayMs,
        maxRetryDelayMs,
        maxAttempts
      );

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
    const result = await publishPendingAuthEmails();

    if (
      (result.sent > 0 || result.retried > 0 || result.failed > 0) &&
      env.nodeEnv !== 'test'
    ) {
      logger.info('auth_email_outbox_publish_completed', result);
    }
  } catch (error) {
    if (env.nodeEnv !== 'test') {
      logger.error('auth_email_outbox_publish_failed', {
        error: logger.serializeError(error)
      });
    }
  } finally {
    running = false;
  }
}

function startAuthEmailOutboxPublisher() {
  if (!env.authEmailOutboxPublisherEnabled || env.nodeEnv === 'test' || intervalId) {
    return () => {};
  }

  startupTimeoutId = setTimeout(() => {
    startupTimeoutId = null;
    void runOnce();
  }, 500);
  startupTimeoutId.unref?.();

  intervalId = setInterval(runOnce, env.authEmailOutboxPublisherIntervalMs);
  intervalId.unref?.();

  return stopAuthEmailOutboxPublisher;
}

function stopAuthEmailOutboxPublisher() {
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
  enqueueEmailVerification,
  enqueuePasswordReset,
  publishPendingAuthEmails,
  startAuthEmailOutboxPublisher,
  stopAuthEmailOutboxPublisher
};
