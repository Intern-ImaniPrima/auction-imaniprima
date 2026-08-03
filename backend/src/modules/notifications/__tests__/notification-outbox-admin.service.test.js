jest.mock('../../../config/prisma', () => ({
  $transaction: jest.fn(),
  auditLog: {
    create: jest.fn()
  },
  notificationOutboxEvent: {
    count: jest.fn(),
    findFirst: jest.fn(),
    findMany: jest.fn(),
    findUnique: jest.fn(),
    groupBy: jest.fn(),
    updateMany: jest.fn()
  }
}));

const prisma = require('../../../config/prisma');
const { NOTIFICATION_OUTBOX_STATUSES, NOTIFICATION_TYPES } = require('../../../constants/notifications');
const ROLES = require('../../../constants/roles');
const notificationOutboxAdminService = require('../notification-outbox-admin.service');

const eventId = '11111111-1111-4111-8111-111111111111';
const notificationId = '22222222-2222-4222-8222-222222222222';
const userId = '33333333-3333-4333-8333-333333333333';
const adminId = '44444444-4444-4444-8444-444444444444';

const adminAuth = {
  userId: adminId,
  roles: [ROLES.ADMIN]
};

function createOutboxEvent(overrides = {}) {
  return {
    id: eventId,
    notificationId,
    status: NOTIFICATION_OUTBOX_STATUSES.FAILED,
    attemptCount: 10,
    availableAt: new Date('2026-07-21T07:00:00.000Z'),
    lockedAt: null,
    publishedAt: null,
    lastError: 'socket unavailable',
    createdAt: new Date('2026-07-21T06:00:00.000Z'),
    updatedAt: new Date('2026-07-21T07:00:00.000Z'),
    notification: {
      id: notificationId,
      userId,
      type: NOTIFICATION_TYPES.PAYMENT_SUCCEEDED,
      title: 'Payment berhasil',
      message: 'Pembayaran simulasi berhasil.',
      referenceType: 'RENTAL_ORDER',
      referenceId: '55555555-5555-4555-8555-555555555555',
      readAt: null,
      createdAt: new Date('2026-07-21T06:00:00.000Z'),
      user: {
        id: userId,
        name: 'Buyer User',
        email: 'buyer@example.test',
        verificationStatus: 'VERIFIED'
      }
    },
    ...overrides
  };
}

describe('Notification outbox admin service', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    prisma.$transaction.mockImplementation(async (operations) => {
      if (typeof operations === 'function') {
        return operations(prisma);
      }

      return Promise.all(operations);
    });
  });

  it('returns operational metrics with zero-filled statuses', async () => {
    const now = new Date('2026-07-21T08:00:00.000Z');
    prisma.notificationOutboxEvent.groupBy.mockResolvedValue([
      {
        status: NOTIFICATION_OUTBOX_STATUSES.PENDING,
        _count: { _all: 3 }
      },
      {
        status: NOTIFICATION_OUTBOX_STATUSES.FAILED,
        _count: { _all: 1 }
      }
    ]);
    prisma.notificationOutboxEvent.count.mockResolvedValue(2);
    prisma.notificationOutboxEvent.findFirst
      .mockResolvedValueOnce({ createdAt: new Date('2026-07-21T06:00:00.000Z') })
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ createdAt: new Date('2026-07-21T05:00:00.000Z') });

    const result = await notificationOutboxAdminService.getMetrics(now);

    expect(result).toEqual({
      total: 4,
      byStatus: {
        PENDING: 3,
        PROCESSING: 0,
        PUBLISHED: 0,
        FAILED: 1
      },
      duePending: 2,
      oldestPendingAt: new Date('2026-07-21T06:00:00.000Z'),
      oldestProcessingLockedAt: null,
      oldestFailedAt: new Date('2026-07-21T05:00:00.000Z'),
      generatedAt: now
    });
  });

  it('lists filtered outbox events with notification context', async () => {
    prisma.notificationOutboxEvent.count.mockResolvedValue(1);
    prisma.notificationOutboxEvent.findMany.mockResolvedValue([createOutboxEvent()]);

    const result = await notificationOutboxAdminService.listEvents({
      status: NOTIFICATION_OUTBOX_STATUSES.FAILED,
      page: 2,
      limit: 5
    });

    expect(prisma.notificationOutboxEvent.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          status: NOTIFICATION_OUTBOX_STATUSES.FAILED
        },
        skip: 5,
        take: 5
      })
    );
    expect(result.items[0]).toMatchObject({
      id: eventId,
      status: NOTIFICATION_OUTBOX_STATUSES.FAILED,
      notification: {
        id: notificationId,
        user: {
          email: 'buyer@example.test'
        }
      }
    });
    expect(result.meta).toEqual({
      page: 2,
      limit: 5,
      total: 1,
      totalPages: 1
    });
  });

  it('atomically queues a failed event for retry and writes an audit log', async () => {
    prisma.notificationOutboxEvent.findUnique
      .mockResolvedValueOnce(createOutboxEvent())
      .mockResolvedValueOnce(
        createOutboxEvent({
          status: NOTIFICATION_OUTBOX_STATUSES.PENDING,
          attemptCount: 0,
          lastError: null
        })
      );
    prisma.notificationOutboxEvent.updateMany.mockResolvedValue({ count: 1 });
    prisma.auditLog.create.mockResolvedValue({});

    const result = await notificationOutboxAdminService.retryFailedEvent(eventId, adminAuth);

    expect(prisma.notificationOutboxEvent.updateMany).toHaveBeenCalledWith({
      where: {
        id: eventId,
        status: NOTIFICATION_OUTBOX_STATUSES.FAILED
      },
      data: {
        status: NOTIFICATION_OUTBOX_STATUSES.PENDING,
        attemptCount: 0,
        availableAt: expect.any(Date),
        lockedAt: null,
        publishedAt: null,
        lastError: null
      }
    });
    expect(prisma.auditLog.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          actorId: adminId,
          action: 'NOTIFICATION_OUTBOX_RETRY_REQUESTED',
          entityId: eventId
        })
      })
    );
    expect(result.status).toBe(NOTIFICATION_OUTBOX_STATUSES.PENDING);
  });

  it('rejects retry for a non-failed event without writing audit data', async () => {
    prisma.notificationOutboxEvent.findUnique.mockResolvedValue(
      createOutboxEvent({
        status: NOTIFICATION_OUTBOX_STATUSES.PUBLISHED
      })
    );

    await expect(notificationOutboxAdminService.retryFailedEvent(eventId, adminAuth)).rejects.toMatchObject({
      statusCode: 409,
      message: 'Only failed notification outbox events can be retried'
    });

    expect(prisma.notificationOutboxEvent.updateMany).not.toHaveBeenCalled();
    expect(prisma.auditLog.create).not.toHaveBeenCalled();
  });

  it('does not write duplicate audit data when retry loses a status race', async () => {
    prisma.notificationOutboxEvent.findUnique.mockResolvedValue(createOutboxEvent());
    prisma.notificationOutboxEvent.updateMany.mockResolvedValue({ count: 0 });

    await expect(notificationOutboxAdminService.retryFailedEvent(eventId, adminAuth)).rejects.toMatchObject({
      statusCode: 409,
      message: 'Notification outbox event is no longer failed'
    });

    expect(prisma.auditLog.create).not.toHaveBeenCalled();
  });
});
