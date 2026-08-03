jest.mock('../../../config/prisma', () => ({
  $transaction: jest.fn(),
  notificationOutboxEvent: {
    findMany: jest.fn(),
    findUnique: jest.fn(),
    updateMany: jest.fn()
  }
}));

jest.mock('../../../realtime/socket', () => ({
  emitNotificationCreated: jest.fn()
}));

const prisma = require('../../../config/prisma');
const { NOTIFICATION_OUTBOX_STATUSES, NOTIFICATION_TYPES } = require('../../../constants/notifications');
const { emitNotificationCreated } = require('../../../realtime/socket');
const { publishPendingNotifications } = require('../notification-outbox.service');

const eventId = '11111111-1111-4111-8111-111111111111';
const notificationId = '22222222-2222-4222-8222-222222222222';
const userId = '33333333-3333-4333-8333-333333333333';
const now = new Date('2026-07-20T12:00:00.000Z');

function createNotification() {
  return {
    id: notificationId,
    userId,
    type: NOTIFICATION_TYPES.PAYMENT_SUCCEEDED,
    title: 'Payment berhasil',
    message: 'Pembayaran simulasi berhasil.',
    referenceType: 'RENTAL_ORDER',
    referenceId: '44444444-4444-4444-8444-444444444444',
    readAt: null,
    createdAt: new Date('2026-07-20T11:59:00.000Z')
  };
}

function createClaimedEvent(overrides = {}) {
  return {
    id: eventId,
    notificationId,
    status: NOTIFICATION_OUTBOX_STATUSES.PROCESSING,
    attemptCount: 1,
    availableAt: new Date('2026-07-20T11:59:00.000Z'),
    lockedAt: now,
    publishedAt: null,
    lastError: null,
    createdAt: new Date('2026-07-20T11:59:00.000Z'),
    updatedAt: now,
    notification: createNotification(),
    ...overrides
  };
}

function mockRecovery({ failedClaims = 0, recovered = 0, exhausted = 0 } = {}) {
  prisma.notificationOutboxEvent.updateMany
    .mockResolvedValueOnce({ count: failedClaims })
    .mockResolvedValueOnce({ count: recovered })
    .mockResolvedValueOnce({ count: exhausted });
}

describe('Notification outbox publisher', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    prisma.notificationOutboxEvent.updateMany.mockReset();
    prisma.notificationOutboxEvent.findMany.mockReset();
    prisma.notificationOutboxEvent.findUnique.mockReset();
    prisma.$transaction.mockImplementation(async (operations) => Promise.all(operations));
    emitNotificationCreated.mockReturnValue(true);
  });

  it('claims and publishes a committed notification', async () => {
    mockRecovery();
    prisma.notificationOutboxEvent.findMany.mockResolvedValue([{ id: eventId }]);
    prisma.notificationOutboxEvent.updateMany
      .mockResolvedValueOnce({ count: 1 })
      .mockResolvedValueOnce({ count: 1 });
    prisma.notificationOutboxEvent.findUnique.mockResolvedValue(createClaimedEvent());

    const result = await publishPendingNotifications({
      now,
      batchSize: 10,
      leaseMs: 30_000,
      retryDelayMs: 1000,
      maxAttempts: 3,
      eventIds: [eventId]
    });

    expect(emitNotificationCreated).toHaveBeenCalledWith(createNotification());
    expect(prisma.notificationOutboxEvent.updateMany).toHaveBeenLastCalledWith({
      where: {
        id: eventId,
        status: NOTIFICATION_OUTBOX_STATUSES.PROCESSING,
        lockedAt: now
      },
      data: {
        status: NOTIFICATION_OUTBOX_STATUSES.PUBLISHED,
        lockedAt: null,
        publishedAt: now,
        lastError: null
      }
    });
    expect(result).toMatchObject({
      scanned: 1,
      claimed: 1,
      published: 1,
      retried: 0,
      failed: 0,
      skipped: 0
    });
  });

  it('retries with backoff when realtime is not initialized', async () => {
    mockRecovery();
    prisma.notificationOutboxEvent.findMany.mockResolvedValue([{ id: eventId }]);
    prisma.notificationOutboxEvent.updateMany
      .mockResolvedValueOnce({ count: 1 })
      .mockResolvedValueOnce({ count: 1 });
    prisma.notificationOutboxEvent.findUnique.mockResolvedValue(createClaimedEvent());
    emitNotificationCreated.mockReturnValue(false);

    const result = await publishPendingNotifications({
      now,
      batchSize: 10,
      leaseMs: 30_000,
      retryDelayMs: 1000,
      maxAttempts: 3
    });

    expect(prisma.notificationOutboxEvent.updateMany).toHaveBeenLastCalledWith({
      where: {
        id: eventId,
        status: NOTIFICATION_OUTBOX_STATUSES.PROCESSING,
        lockedAt: now
      },
      data: {
        status: NOTIFICATION_OUTBOX_STATUSES.PENDING,
        availableAt: new Date('2026-07-20T12:00:01.000Z'),
        lockedAt: null,
        lastError: 'Realtime server is not initialized'
      }
    });
    expect(result.retried).toBe(1);
    expect(result.published).toBe(0);
  });

  it('moves an exhausted notification to failed state', async () => {
    mockRecovery();
    prisma.notificationOutboxEvent.findMany.mockResolvedValue([{ id: eventId }]);
    prisma.notificationOutboxEvent.updateMany
      .mockResolvedValueOnce({ count: 1 })
      .mockResolvedValueOnce({ count: 1 });
    prisma.notificationOutboxEvent.findUnique.mockResolvedValue(
      createClaimedEvent({
        attemptCount: 3
      })
    );
    emitNotificationCreated.mockImplementation(() => {
      throw new Error('socket publish failed');
    });

    const result = await publishPendingNotifications({
      now,
      batchSize: 10,
      leaseMs: 30_000,
      retryDelayMs: 1000,
      maxAttempts: 3
    });

    expect(prisma.notificationOutboxEvent.updateMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: NOTIFICATION_OUTBOX_STATUSES.FAILED,
          lockedAt: null,
          lastError: 'socket publish failed'
        })
      })
    );
    expect(result.failed).toBe(1);
    expect(result.retried).toBe(0);
  });

  it('skips a candidate already claimed by another publisher', async () => {
    mockRecovery();
    prisma.notificationOutboxEvent.findMany.mockResolvedValue([{ id: eventId }]);
    prisma.notificationOutboxEvent.updateMany.mockResolvedValueOnce({ count: 0 });

    const result = await publishPendingNotifications({
      now,
      batchSize: 10,
      leaseMs: 30_000,
      retryDelayMs: 1000,
      maxAttempts: 3
    });

    expect(prisma.notificationOutboxEvent.findUnique).not.toHaveBeenCalled();
    expect(emitNotificationCreated).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      claimed: 0,
      published: 0,
      skipped: 1
    });
  });

  it('recovers stale leases and dead-letters exhausted records', async () => {
    mockRecovery({
      failedClaims: 1,
      recovered: 2,
      exhausted: 1
    });
    prisma.notificationOutboxEvent.findMany.mockResolvedValue([]);

    const result = await publishPendingNotifications({
      now,
      batchSize: 10,
      leaseMs: 30_000,
      retryDelayMs: 1000,
      maxAttempts: 3
    });

    expect(result).toMatchObject({
      scanned: 0,
      recovered: 2,
      failed: 2
    });
  });

  it('rejects invalid publisher options', async () => {
    await expect(
      publishPendingNotifications({
        now: new Date('invalid'),
        batchSize: 0,
        leaseMs: 0,
        retryDelayMs: 0,
        maxAttempts: 0
      })
    ).rejects.toThrow('now must be a valid Date');

    expect(prisma.notificationOutboxEvent.findMany).not.toHaveBeenCalled();
  });
});
