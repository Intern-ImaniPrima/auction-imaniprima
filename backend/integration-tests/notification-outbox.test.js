const crypto = require('crypto');

jest.mock('../src/realtime/socket', () => ({
  emitAllNotificationsRead: jest.fn(),
  emitNotificationCreated: jest.fn(() => true),
  emitNotificationRead: jest.fn()
}));

const prisma = require('../src/config/prisma');
const { NOTIFICATION_TYPES } = require('../src/constants/notifications');
const { emitNotificationCreated } = require('../src/realtime/socket');
const {
  cleanupPublishedOutboxEvents
} = require('../src/modules/notifications/notification-outbox-cleanup.service');
const { publishPendingNotifications } = require('../src/modules/notifications/notification-outbox.service');
const notificationService = require('../src/modules/notifications/notification.service');

const fixture = {
  userId: crypto.randomUUID(),
  notificationIds: []
};

async function cleanupFixture() {
  await prisma.notification.deleteMany({
    where: {
      userId: fixture.userId
    }
  });
  await prisma.user.deleteMany({
    where: {
      id: fixture.userId
    }
  });
}

async function createDeferredNotification(referenceId) {
  const availableAt = new Date('2099-01-01T00:00:00.000Z');
  const notification = await prisma.$transaction(async (tx) => {
    const created = await notificationService.createForUser(tx, {
      userId: fixture.userId,
      type: NOTIFICATION_TYPES.PAYMENT_SUCCEEDED,
      title: 'Outbox integration notification',
      message: 'Notification is published only after commit.',
      referenceType: 'RENTAL_ORDER',
      referenceId
    });

    await tx.notificationOutboxEvent.update({
      where: {
        notificationId: created.id
      },
      data: {
        availableAt
      }
    });

    return created;
  });

  fixture.notificationIds.push(notification.id);
  return notification;
}

describe('PostgreSQL notification outbox', () => {
  beforeAll(async () => {
    await cleanupFixture();
    await prisma.user.create({
      data: {
        id: fixture.userId,
        name: 'Notification Outbox Integration User',
        email: `notification-outbox-${fixture.userId}@example.test`,
        passwordHash: 'integration-test-only',
        verificationStatus: 'VERIFIED',
        status: 'ACTIVE'
      }
    });
  });

  beforeEach(() => {
    jest.clearAllMocks();
    emitNotificationCreated.mockReturnValue(true);
  });

  afterAll(async () => {
    await cleanupFixture();
    await prisma.$disconnect();
  });

  it('rolls back both notification and outbox without emitting realtime data', async () => {
    const referenceId = crypto.randomUUID();
    let rolledBackNotificationId = null;

    await expect(
      prisma.$transaction(async (tx) => {
        const notification = await notificationService.createForUser(tx, {
          userId: fixture.userId,
          type: NOTIFICATION_TYPES.PAYMENT_SUCCEEDED,
          title: 'Rolled back notification',
          message: 'This notification must not survive the transaction.',
          referenceType: 'RENTAL_ORDER',
          referenceId
        });
        rolledBackNotificationId = notification.id;

        expect(emitNotificationCreated).not.toHaveBeenCalled();
        throw new Error('force transaction rollback');
      })
    ).rejects.toThrow('force transaction rollback');

    const [notification, outboxEvent] = await Promise.all([
      prisma.notification.findUnique({
        where: {
          id: rolledBackNotificationId
        }
      }),
      prisma.notificationOutboxEvent.findUnique({
        where: {
          notificationId: rolledBackNotificationId
        }
      })
    ]);

    expect(notification).toBeNull();
    expect(outboxEvent).toBeNull();
    expect(emitNotificationCreated).not.toHaveBeenCalled();
  });

  it('publishes a committed notification only once when publishers race', async () => {
    const notification = await createDeferredNotification(crypto.randomUUID());
    const outboxEvent = await prisma.notificationOutboxEvent.findUnique({
      where: {
        notificationId: notification.id
      }
    });
    const publishAt = new Date('2100-01-01T00:00:00.000Z');

    expect(outboxEvent.status).toBe('PENDING');
    expect(emitNotificationCreated).not.toHaveBeenCalled();

    const results = await Promise.all([
      publishPendingNotifications({
        now: publishAt,
        batchSize: 10,
        leaseMs: 30_000,
        retryDelayMs: 1000,
        maxAttempts: 3,
        eventIds: [outboxEvent.id]
      }),
      publishPendingNotifications({
        now: publishAt,
        batchSize: 10,
        leaseMs: 30_000,
        retryDelayMs: 1000,
        maxAttempts: 3,
        eventIds: [outboxEvent.id]
      })
    ]);

    const persistedOutbox = await prisma.notificationOutboxEvent.findUnique({
      where: {
        id: outboxEvent.id
      }
    });

    expect(results.reduce((total, result) => total + result.published, 0)).toBe(1);
    expect(emitNotificationCreated).toHaveBeenCalledTimes(1);
    expect(emitNotificationCreated).toHaveBeenCalledWith(expect.objectContaining({ id: notification.id }));
    expect(persistedOutbox).toMatchObject({
      status: 'PUBLISHED',
      attemptCount: 1,
      publishedAt: publishAt,
      lockedAt: null,
      lastError: null
    });
  });

  it('removes expired published outbox events without deleting user notifications', async () => {
    const notification = await createDeferredNotification(crypto.randomUUID());
    const publishedAt = new Date('2099-01-01T00:00:00.000Z');
    const cleanupAt = new Date('2099-01-03T00:00:00.000Z');
    const outboxEvent = await prisma.notificationOutboxEvent.update({
      where: {
        notificationId: notification.id
      },
      data: {
        status: 'PUBLISHED',
        publishedAt,
        availableAt: publishedAt,
        attemptCount: 1
      }
    });

    const result = await cleanupPublishedOutboxEvents({
      now: cleanupAt,
      retentionHours: 24,
      batchSize: 10,
      eventIds: [outboxEvent.id]
    });

    const persistedNotification = await prisma.notification.findUnique({
      where: {
        id: notification.id
      }
    });
    const persistedOutbox = await prisma.notificationOutboxEvent.findUnique({
      where: {
        id: outboxEvent.id
      }
    });

    expect(result).toMatchObject({
      scanned: 1,
      deleted: 1
    });
    expect(persistedNotification).not.toBeNull();
    expect(persistedOutbox).toBeNull();
  });
});
