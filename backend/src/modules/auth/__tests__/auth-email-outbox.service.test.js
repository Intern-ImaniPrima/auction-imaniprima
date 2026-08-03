process.env.AUTH_EMAIL_OUTBOX_ENCRYPTION_SECRET =
  'unit-test-auth-email-outbox-encryption-secret';

jest.mock('../../../config/prisma', () => ({
  $transaction: jest.fn(),
  authEmailOutboxEvent: {
    create: jest.fn(),
    findMany: jest.fn(),
    findUnique: jest.fn(),
    updateMany: jest.fn()
  },
  emailVerificationToken: {
    create: jest.fn(),
    updateMany: jest.fn()
  },
  passwordResetToken: {
    create: jest.fn(),
    updateMany: jest.fn()
  }
}));

jest.mock('../auth-email.service', () => ({
  sendEmailVerification: jest.fn(),
  sendPasswordReset: jest.fn()
}));

const prisma = require('../../../config/prisma');
const {
  AUTH_EMAIL_OUTBOX_STATUSES,
  AUTH_EMAIL_PURPOSES
} = require('../../../constants/auth-email');
const { decryptToken, encryptToken } = require('../auth-email-outbox-crypto');
const authEmailService = require('../auth-email.service');
const {
  enqueueEmailVerification,
  enqueuePasswordReset,
  publishPendingAuthEmails
} = require('../auth-email-outbox.service');

const eventId = '11111111-1111-4111-8111-111111111111';
const lockToken = '22222222-2222-4222-8222-222222222222';
const userId = '33333333-3333-4333-8333-333333333333';
const verificationTokenId = '44444444-4444-4444-8444-444444444444';
const resetTokenId = '55555555-5555-4555-8555-555555555555';
const now = new Date('2026-07-29T09:00:00.000Z');
const expiresAt = new Date('2026-07-29T10:00:00.000Z');
const token = 'a'.repeat(64);

function createUser() {
  return {
    id: userId,
    name: 'Buyer Example',
    email: 'buyer@example.com',
    status: 'ACTIVE'
  };
}

function createClaimedVerificationEvent(overrides = {}) {
  return {
    id: eventId,
    userId,
    purpose: AUTH_EMAIL_PURPOSES.EMAIL_VERIFICATION,
    status: AUTH_EMAIL_OUTBOX_STATUSES.PROCESSING,
    recipientEmail: 'buyer@example.com',
    recipientName: 'Buyer Example',
    encryptedToken: encryptToken(token),
    emailVerificationTokenId: verificationTokenId,
    passwordResetTokenId: null,
    expiresAt,
    attemptCount: 1,
    availableAt: now,
    lockedAt: now,
    lockToken,
    sentAt: null,
    messageId: null,
    lastError: null,
    emailVerificationToken: {
      id: verificationTokenId,
      consumedAt: null,
      expiresAt
    },
    passwordResetToken: null,
    ...overrides
  };
}

function mockPublishCandidate(event = createClaimedVerificationEvent()) {
  prisma.authEmailOutboxEvent.findMany
    .mockResolvedValueOnce([])
    .mockResolvedValueOnce([{ id: event.id }]);
  prisma.authEmailOutboxEvent.updateMany
    .mockResolvedValueOnce({ count: 0 })
    .mockResolvedValueOnce({ count: 1 });
  prisma.authEmailOutboxEvent.findUnique.mockResolvedValue(event);
}

describe('Auth email outbox service', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers();
    jest.setSystemTime(now);
    prisma.$transaction.mockImplementation(async (operation) => operation(prisma));
    authEmailService.sendEmailVerification.mockResolvedValue({
      provider: 'smtp',
      messageId: '<auth-email-message@example.com>'
    });
    authEmailService.sendPasswordReset.mockResolvedValue({
      provider: 'smtp',
      messageId: '<auth-reset-message@example.com>'
    });
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('atomically creates a verification token and encrypted outbox event', async () => {
    prisma.emailVerificationToken.create.mockResolvedValue({
      id: verificationTokenId
    });
    prisma.authEmailOutboxEvent.create.mockResolvedValue({
      id: eventId,
      status: AUTH_EMAIL_OUTBOX_STATUSES.PENDING
    });

    const result = await enqueueEmailVerification({
      user: createUser(),
      token,
      tokenHash: 'verification-token-hash',
      expiresAt
    });

    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(prisma.emailVerificationToken.create).toHaveBeenCalledWith({
      data: {
        userId,
        tokenHash: 'verification-token-hash',
        expiresAt
      }
    });
    const eventData = prisma.authEmailOutboxEvent.create.mock.calls[0][0].data;
    expect(eventData).toMatchObject({
      userId,
      purpose: AUTH_EMAIL_PURPOSES.EMAIL_VERIFICATION,
      recipientEmail: 'buyer@example.com',
      recipientName: 'Buyer Example',
      expiresAt,
      emailVerificationTokenId: verificationTokenId
    });
    expect(eventData.encryptedToken).not.toContain(token);
    expect(decryptToken(eventData.encryptedToken)).toBe(token);
    expect(result).toEqual({
      tokenId: verificationTokenId,
      eventId,
      status: AUTH_EMAIL_OUTBOX_STATUSES.PENDING
    });
  });

  it('links a password reset event only to its reset token', async () => {
    prisma.passwordResetToken.create.mockResolvedValue({
      id: resetTokenId
    });
    prisma.authEmailOutboxEvent.create.mockResolvedValue({
      id: eventId,
      status: AUTH_EMAIL_OUTBOX_STATUSES.PENDING
    });

    await enqueuePasswordReset({
      user: createUser(),
      token,
      tokenHash: 'password-reset-token-hash',
      expiresAt
    });

    expect(prisma.authEmailOutboxEvent.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        purpose: AUTH_EMAIL_PURPOSES.PASSWORD_RESET,
        passwordResetTokenId: resetTokenId
      })
    });
    expect(
      prisma.authEmailOutboxEvent.create.mock.calls[0][0].data
    ).not.toHaveProperty('emailVerificationTokenId');
  });

  it('claims, decrypts, delivers, and marks a verification email as sent', async () => {
    mockPublishCandidate();
    prisma.authEmailOutboxEvent.updateMany.mockResolvedValueOnce({ count: 1 });

    const result = await publishPendingAuthEmails({
      now,
      batchSize: 10,
      leaseMs: 30_000,
      retryDelayMs: 1000,
      maxRetryDelayMs: 60_000,
      maxAttempts: 3,
      eventIds: [eventId]
    });

    expect(authEmailService.sendEmailVerification).toHaveBeenCalledWith({
      to: 'buyer@example.com',
      name: 'Buyer Example',
      token,
      expiresAt,
      outboxEventId: eventId
    });
    expect(prisma.authEmailOutboxEvent.updateMany).toHaveBeenLastCalledWith({
      where: {
        id: eventId,
        status: AUTH_EMAIL_OUTBOX_STATUSES.PROCESSING,
        lockToken
      },
      data: {
        status: AUTH_EMAIL_OUTBOX_STATUSES.SENT,
        lockedAt: null,
        lockToken: null,
        sentAt: now,
        messageId: '<auth-email-message@example.com>',
        lastError: null
      }
    });
    expect(result).toMatchObject({
      scanned: 1,
      claimed: 1,
      sent: 1,
      retried: 0,
      failed: 0,
      skipped: 0
    });
  });

  it('releases a temporary SMTP failure using exponential backoff', async () => {
    mockPublishCandidate(
      createClaimedVerificationEvent({
        attemptCount: 2
      })
    );
    prisma.authEmailOutboxEvent.updateMany.mockResolvedValueOnce({ count: 1 });
    const smtpError = new Error('Mailbox is temporarily unavailable');
    smtpError.responseCode = 421;
    authEmailService.sendEmailVerification.mockRejectedValue(smtpError);

    const result = await publishPendingAuthEmails({
      now,
      batchSize: 10,
      leaseMs: 30_000,
      retryDelayMs: 1000,
      maxRetryDelayMs: 60_000,
      maxAttempts: 4
    });

    expect(prisma.authEmailOutboxEvent.updateMany).toHaveBeenLastCalledWith({
      where: {
        id: eventId,
        status: AUTH_EMAIL_OUTBOX_STATUSES.PROCESSING,
        lockToken
      },
      data: {
        status: AUTH_EMAIL_OUTBOX_STATUSES.PENDING,
        availableAt: new Date('2026-07-29T09:00:02.000Z'),
        lockedAt: null,
        lockToken: null,
        lastError: 'Mailbox is temporarily unavailable'
      }
    });
    expect(result.retried).toBe(1);
    expect(result.sent).toBe(0);
  });

  it('dead-letters a permanent SMTP failure and invalidates its token', async () => {
    mockPublishCandidate();
    prisma.authEmailOutboxEvent.updateMany.mockResolvedValueOnce({ count: 1 });
    prisma.emailVerificationToken.updateMany.mockResolvedValue({ count: 1 });
    const smtpError = new Error('Recipient rejected');
    smtpError.responseCode = 550;
    authEmailService.sendEmailVerification.mockRejectedValue(smtpError);

    const result = await publishPendingAuthEmails({
      now,
      batchSize: 10,
      leaseMs: 30_000,
      retryDelayMs: 1000,
      maxRetryDelayMs: 60_000,
      maxAttempts: 3
    });

    expect(prisma.emailVerificationToken.updateMany).toHaveBeenCalledWith({
      where: {
        id: verificationTokenId,
        consumedAt: null
      },
      data: {
        consumedAt: now
      }
    });
    expect(prisma.authEmailOutboxEvent.updateMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: AUTH_EMAIL_OUTBOX_STATUSES.FAILED,
          lockedAt: null,
          lockToken: null,
          lastError: 'Recipient rejected'
        })
      })
    );
    expect(result.failed).toBe(1);
    expect(result.retried).toBe(0);
  });

  it('recovers stale claims and invalidates events whose token expired before delivery', async () => {
    const expiredAt = new Date('2026-07-29T08:59:00.000Z');
    prisma.authEmailOutboxEvent.updateMany
      .mockResolvedValueOnce({ count: 2 })
      .mockResolvedValueOnce({ count: 1 });
    prisma.authEmailOutboxEvent.findMany
      .mockResolvedValueOnce([
        {
          id: eventId,
          purpose: AUTH_EMAIL_PURPOSES.EMAIL_VERIFICATION,
          attemptCount: 0,
          expiresAt: expiredAt,
          emailVerificationTokenId: verificationTokenId,
          passwordResetTokenId: null
        }
      ])
      .mockResolvedValueOnce([]);
    prisma.emailVerificationToken.updateMany.mockResolvedValue({ count: 1 });

    const result = await publishPendingAuthEmails({
      now,
      batchSize: 10,
      leaseMs: 30_000,
      retryDelayMs: 1000,
      maxRetryDelayMs: 60_000,
      maxAttempts: 3
    });

    expect(prisma.emailVerificationToken.updateMany).toHaveBeenCalledWith({
      where: {
        id: verificationTokenId,
        consumedAt: null
      },
      data: {
        consumedAt: now
      }
    });
    expect(result).toMatchObject({
      scanned: 0,
      recovered: 2,
      failed: 1
    });
  });

  it('rejects invalid publisher options before querying', async () => {
    await expect(
      publishPendingAuthEmails({
        now: new Date('invalid'),
        batchSize: 0,
        leaseMs: 0,
        retryDelayMs: 0,
        maxRetryDelayMs: 0,
        maxAttempts: 0
      })
    ).rejects.toThrow('now must be a valid Date');

    expect(prisma.authEmailOutboxEvent.findMany).not.toHaveBeenCalled();
  });
});
