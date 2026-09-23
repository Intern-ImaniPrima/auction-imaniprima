const prisma = require('../../config/prisma');
const { NOTIFICATION_OUTBOX_STATUSES } = require('../../constants/notifications');
const HttpError = require('../../utils/http-error');
const auditLogService = require('../audit-logs/audit-log.service');
const {
  notificationOutboxInclude,
  serializeNotificationOutboxEvent
} = require('./notification-outbox.serializer');

function emptyStatusCounts() {
  return Object.fromEntries(Object.values(NOTIFICATION_OUTBOX_STATUSES).map((status) => [status, 0]));
}

async function getMetrics(now = new Date()) {
  const [groupedCounts, duePending, oldestPending, oldestProcessing, oldestFailed] =
    await prisma.$transaction([
      prisma.notificationOutboxEvent.groupBy({
        by: ['status'],
        _count: {
          _all: true
        }
      }),
      prisma.notificationOutboxEvent.count({
        where: {
          status: NOTIFICATION_OUTBOX_STATUSES.PENDING,
          availableAt: {
            lte: now
          }
        }
      }),
      prisma.notificationOutboxEvent.findFirst({
        where: {
          status: NOTIFICATION_OUTBOX_STATUSES.PENDING
        },
        orderBy: {
          createdAt: 'asc'
        },
        select: {
          createdAt: true
        }
      }),
      prisma.notificationOutboxEvent.findFirst({
        where: {
          status: NOTIFICATION_OUTBOX_STATUSES.PROCESSING
        },
        orderBy: {
          lockedAt: 'asc'
        },
        select: {
          lockedAt: true
        }
      }),
      prisma.notificationOutboxEvent.findFirst({
        where: {
          status: NOTIFICATION_OUTBOX_STATUSES.FAILED
        },
        orderBy: {
          createdAt: 'asc'
        },
        select: {
          createdAt: true
        }
      })
    ]);

  const byStatus = emptyStatusCounts();
  groupedCounts.forEach((row) => {
    byStatus[row.status] = row._count?._all || 0;
  });

  return {
    total: Object.values(byStatus).reduce((sum, count) => sum + count, 0),
    byStatus,
    duePending,
    oldestPendingAt: oldestPending?.createdAt || null,
    oldestProcessingLockedAt: oldestProcessing?.lockedAt || null,
    oldestFailedAt: oldestFailed?.createdAt || null,
    generatedAt: now
  };
}

async function listEvents(query) {
  const page = query.page || 1;
  const limit = query.limit || 20;
  const where = {};

  if (query.status) {
    where.status = query.status;
  }

  const [total, events] = await prisma.$transaction([
    prisma.notificationOutboxEvent.count({
      where
    }),
    prisma.notificationOutboxEvent.findMany({
      where,
      orderBy: {
        createdAt: 'desc'
      },
      skip: (page - 1) * limit,
      take: limit,
      include: notificationOutboxInclude
    })
  ]);

  return {
    items: events.map(serializeNotificationOutboxEvent),
    meta: {
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit)
    }
  };
}

async function retryFailedEvent(id, auth) {
  return prisma.$transaction(async (tx) => {
    const existingEvent = await tx.notificationOutboxEvent.findUnique({
      where: {
        id
      },
      include: notificationOutboxInclude
    });

    if (!existingEvent) {
      throw new HttpError(404, 'Notification outbox event not found');
    }

    if (existingEvent.status !== NOTIFICATION_OUTBOX_STATUSES.FAILED) {
      throw new HttpError(409, 'Only failed notification outbox events can be retried');
    }

    const availableAt = new Date();
    const retry = await tx.notificationOutboxEvent.updateMany({
      where: {
        id,
        status: NOTIFICATION_OUTBOX_STATUSES.FAILED
      },
      data: {
        status: NOTIFICATION_OUTBOX_STATUSES.PENDING,
        attemptCount: 0,
        availableAt,
        lockedAt: null,
        publishedAt: null,
        lastError: null
      }
    });

    if (retry.count !== 1) {
      throw new HttpError(409, 'Notification outbox event is no longer failed');
    }

    const retriedEvent = await tx.notificationOutboxEvent.findUnique({
      where: {
        id
      },
      include: notificationOutboxInclude
    });

    if (!retriedEvent) {
      throw new HttpError(409, 'Notification outbox event is no longer available');
    }

    await auditLogService.create(
      {
        actorId: auth.userId,
        actorRole: auth.roles[0],
        action: 'NOTIFICATION_OUTBOX_RETRY_REQUESTED',
        entityType: 'NotificationOutboxEvent',
        entityId: id,
        statusCode: 200,
        metadata: {
          notificationId: existingEvent.notificationId,
          previousAttemptCount: existingEvent.attemptCount,
          previousError: existingEvent.lastError,
          availableAt: availableAt.toISOString()
        }
      },
      tx
    );

    return serializeNotificationOutboxEvent(retriedEvent);
  });
}

module.exports = {
  getMetrics,
  listEvents,
  retryFailedEvent
};
