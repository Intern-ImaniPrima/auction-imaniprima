jest.mock('../../../config/prisma', () => ({
  $transaction: jest.fn(),
  notification: {
    count: jest.fn(),
    create: jest.fn(),
    findMany: jest.fn(),
    findUnique: jest.fn(),
    update: jest.fn(),
    updateMany: jest.fn()
  }
}));

const prisma = require('../../../config/prisma');
const { NOTIFICATION_READ_FILTERS, NOTIFICATION_TYPES } = require('../../../constants/notifications');
const ROLES = require('../../../constants/roles');
const notificationService = require('../notification.service');

const userId = '11111111-1111-4111-8111-111111111111';
const notificationId = '22222222-2222-4222-8222-222222222222';

const auth = {
  userId,
  roles: [ROLES.BUYER]
};

function createNotification(overrides = {}) {
  return {
    id: notificationId,
    userId,
    type: NOTIFICATION_TYPES.PAYMENT_SUCCEEDED,
    title: 'Payment berhasil',
    message: 'Pembayaran simulasi berhasil.',
    referenceType: 'AUCTION_ORDER',
    referenceId: '33333333-3333-4333-8333-333333333333',
    readAt: null,
    createdAt: new Date('2026-07-01T00:00:00.000Z'),
    ...overrides
  };
}

describe('Notification service', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    prisma.$transaction.mockImplementation(async (operations) => Promise.all(operations));
  });

  it('creates a notification for a user', async () => {
    prisma.notification.create.mockResolvedValue(createNotification());

    await notificationService.createForUser(prisma, {
      userId,
      type: NOTIFICATION_TYPES.PAYMENT_SUCCEEDED,
      title: 'Payment berhasil',
      message: 'Pembayaran simulasi berhasil.',
      referenceType: 'AUCTION_ORDER',
      referenceId: '33333333-3333-4333-8333-333333333333'
    });

    expect(prisma.notification.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        userId,
        type: NOTIFICATION_TYPES.PAYMENT_SUCCEEDED,
        referenceType: 'AUCTION_ORDER',
        outboxEvent: {
          create: {}
        }
      })
    });
  });

  it('lists unread notifications for current user', async () => {
    prisma.notification.count.mockResolvedValue(1);
    prisma.notification.findMany.mockResolvedValue([createNotification()]);

    const result = await notificationService.listMine(auth, {
      read: NOTIFICATION_READ_FILTERS.UNREAD,
      page: 1,
      limit: 20
    });

    expect(prisma.notification.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          userId,
          readAt: null
        }
      })
    );
    expect(result.items).toHaveLength(1);
  });

  it('returns global counters separately from a filtered page with stable tie ordering', async () => {
    prisma.notification.count
      .mockReset()
      .mockResolvedValueOnce(11)
      .mockResolvedValueOnce(61)
      .mockResolvedValueOnce(11);
    prisma.notification.findMany.mockResolvedValue([createNotification()]);
    const result = await notificationService.listMine(auth, { page: 2, limit: 5, read: 'UNREAD' });
    expect(result.counts).toEqual({ all: 61, unread: 11, read: 50 });
    expect(result.meta).toEqual({ page: 2, limit: 5, total: 11, totalPages: 3 });
    expect(prisma.notification.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { userId, readAt: null },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: 5,
        take: 5
      })
    );
    expect(prisma.$transaction).toHaveBeenCalledWith(expect.any(Array), { isolationLevel: 'RepeatableRead' });
  });

  it('lists all notifications for admin operations', async () => {
    prisma.notification.count.mockResolvedValue(1);
    prisma.notification.findMany.mockResolvedValue([
      createNotification({
        user: {
          id: userId,
          name: 'Buyer User',
          email: 'buyer@example.com',
          verificationStatus: 'VERIFIED'
        }
      })
    ]);

    const result = await notificationService.list({
      userId,
      type: NOTIFICATION_TYPES.PAYMENT_SUCCEEDED,
      read: NOTIFICATION_READ_FILTERS.ALL,
      page: 1,
      limit: 20
    });

    expect(prisma.notification.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          userId,
          type: NOTIFICATION_TYPES.PAYMENT_SUCCEEDED
        },
        include: expect.objectContaining({
          user: expect.any(Object)
        })
      })
    );
    expect(result.items[0].user.email).toBe('buyer@example.com');
  });

  it('marks own notification as read', async () => {
    prisma.notification.findUnique.mockResolvedValueOnce(createNotification()).mockResolvedValue(
      createNotification({
        readAt: new Date('2026-07-01T01:00:00.000Z')
      })
    );
    prisma.notification.updateMany.mockResolvedValue({ count: 1 });

    const result = await notificationService.markRead(notificationId, auth);

    expect(prisma.notification.updateMany).toHaveBeenCalledWith({
      where: {
        id: notificationId,
        readAt: null
      },
      data: {
        readAt: expect.any(Date)
      }
    });
    expect(result.readAt).toBeTruthy();
  });

  it('does not write another read transition for an already-read notification', async () => {
    prisma.notification.findUnique.mockResolvedValue(createNotification({ readAt: new Date() }));
    await notificationService.markRead(notificationId, auth);
    expect(prisma.notification.updateMany).not.toHaveBeenCalled();
  });

  it('rejects reading another user notification', async () => {
    prisma.notification.findUnique.mockResolvedValue(
      createNotification({
        userId: '99999999-9999-4999-8999-999999999999'
      })
    );

    await expect(notificationService.markRead(notificationId, auth)).rejects.toMatchObject({
      statusCode: 403,
      message: 'Notification access is not allowed'
    });
  });

  it('marks all unread notifications as read', async () => {
    prisma.notification.updateMany.mockResolvedValue({
      count: 2
    });

    const result = await notificationService.markAllRead(auth);

    expect(prisma.notification.updateMany).toHaveBeenCalledWith({
      where: {
        userId,
        readAt: null
      },
      data: {
        readAt: expect.any(Date)
      }
    });
    expect(result.updatedCount).toBe(2);
  });
});
