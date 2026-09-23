jest.mock('../../../config/prisma', () => ({
  $transaction: jest.fn(),
  authEmailOutboxEvent: {
    count: jest.fn(),
    findFirst: jest.fn(),
    findMany: jest.fn(),
    groupBy: jest.fn()
  }
}));

const prisma = require('../../../config/prisma');
const { AUTH_EMAIL_OUTBOX_STATUSES, AUTH_EMAIL_PURPOSES } = require('../../../constants/auth-email');
const authEmailOutboxAdminService = require('../auth-email-outbox-admin.service');

const eventId = '11111111-1111-4111-8111-111111111111';
const userId = '22222222-2222-4222-8222-222222222222';

function createOutboxEvent(overrides = {}) {
  return {
    id: eventId,
    userId,
    purpose: AUTH_EMAIL_PURPOSES.PASSWORD_RESET,
    status: AUTH_EMAIL_OUTBOX_STATUSES.FAILED,
    recipientEmail: 'buyer@example.test',
    recipientName: 'Buyer User',
    expiresAt: new Date('2026-08-03T09:00:00.000Z'),
    attemptCount: 3,
    availableAt: new Date('2026-08-03T08:00:00.000Z'),
    lockedAt: null,
    sentAt: null,
    messageId: null,
    lastError: 'Recipient rejected',
    createdAt: new Date('2026-08-03T08:00:00.000Z'),
    updatedAt: new Date('2026-08-03T08:05:00.000Z'),
    user: {
      id: userId,
      name: 'Buyer User',
      status: 'ACTIVE',
      emailVerifiedAt: new Date('2026-08-01T08:00:00.000Z'),
      verificationStatus: 'VERIFIED'
    },
    ...overrides
  };
}

describe('Auth email outbox admin service', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    prisma.$transaction.mockImplementation((operations) => Promise.all(operations));
  });

  it('returns operational metrics with zero-filled statuses and purposes', async () => {
    const now = new Date('2026-08-03T10:00:00.000Z');
    prisma.authEmailOutboxEvent.groupBy
      .mockResolvedValueOnce([
        {
          status: AUTH_EMAIL_OUTBOX_STATUSES.PENDING,
          _count: { _all: 3 }
        },
        {
          status: AUTH_EMAIL_OUTBOX_STATUSES.FAILED,
          _count: { _all: 1 }
        }
      ])
      .mockResolvedValueOnce([
        {
          purpose: AUTH_EMAIL_PURPOSES.PASSWORD_RESET,
          _count: { _all: 4 }
        }
      ]);
    prisma.authEmailOutboxEvent.count.mockResolvedValueOnce(2).mockResolvedValueOnce(1);
    prisma.authEmailOutboxEvent.findFirst
      .mockResolvedValueOnce({ createdAt: new Date('2026-08-03T07:00:00.000Z') })
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ updatedAt: new Date('2026-08-03T06:00:00.000Z') })
      .mockResolvedValueOnce({ sentAt: new Date('2026-08-03T05:00:00.000Z') });

    const result = await authEmailOutboxAdminService.getMetrics(now);

    expect(result).toEqual({
      total: 4,
      byStatus: {
        PENDING: 3,
        PROCESSING: 0,
        SENT: 0,
        FAILED: 1
      },
      byPurpose: {
        EMAIL_VERIFICATION: 0,
        PASSWORD_RESET: 4
      },
      duePending: 2,
      expiredPending: 1,
      oldestPendingAt: new Date('2026-08-03T07:00:00.000Z'),
      oldestProcessingLockedAt: null,
      oldestFailedAt: new Date('2026-08-03T06:00:00.000Z'),
      lastSentAt: new Date('2026-08-03T05:00:00.000Z'),
      generatedAt: now
    });
    expect(prisma.authEmailOutboxEvent.count).toHaveBeenNthCalledWith(1, {
      where: {
        status: AUTH_EMAIL_OUTBOX_STATUSES.PENDING,
        availableAt: { lte: now },
        expiresAt: { gt: now }
      }
    });
  });

  it('lists filtered events without selecting or returning auth secrets', async () => {
    prisma.authEmailOutboxEvent.count.mockResolvedValue(1);
    prisma.authEmailOutboxEvent.findMany.mockResolvedValue([createOutboxEvent()]);

    const result = await authEmailOutboxAdminService.listEvents({
      status: AUTH_EMAIL_OUTBOX_STATUSES.FAILED,
      purpose: AUTH_EMAIL_PURPOSES.PASSWORD_RESET,
      userId,
      page: 2,
      limit: 5
    });

    const findManyCall = prisma.authEmailOutboxEvent.findMany.mock.calls[0][0];
    expect(findManyCall).toMatchObject({
      where: {
        status: AUTH_EMAIL_OUTBOX_STATUSES.FAILED,
        purpose: AUTH_EMAIL_PURPOSES.PASSWORD_RESET,
        userId
      },
      skip: 5,
      take: 5
    });
    expect(findManyCall.select).not.toHaveProperty('encryptedToken');
    expect(findManyCall.select).not.toHaveProperty('tokenKeyVersion');
    expect(findManyCall.select).not.toHaveProperty('emailVerificationTokenId');
    expect(findManyCall.select).not.toHaveProperty('passwordResetTokenId');
    expect(findManyCall.select).not.toHaveProperty('lockToken');
    expect(findManyCall.select.user.select).not.toHaveProperty('email');
    expect(result.items[0]).toMatchObject({
      id: eventId,
      recipient: {
        name: 'Buyer User',
        emailMasked: 'bu***@example.test'
      },
      user: {
        id: userId,
        status: 'ACTIVE'
      }
    });
    expect(result.items[0]).not.toHaveProperty('recipientEmail');
    expect(result.items[0]).not.toHaveProperty('encryptedToken');
    expect(result.items[0]).not.toHaveProperty('lockToken');
    expect(result.items[0].user).not.toHaveProperty('email');
    expect(result.meta).toEqual({
      page: 2,
      limit: 5,
      total: 1,
      totalPages: 1
    });
  });

  it('rejects an invalid metrics timestamp before querying the database', async () => {
    await expect(authEmailOutboxAdminService.getMetrics(new Date('invalid'))).rejects.toThrow(
      'now must be a valid Date'
    );

    expect(prisma.authEmailOutboxEvent.groupBy).not.toHaveBeenCalled();
  });
});
