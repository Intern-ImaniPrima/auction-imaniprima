const prisma = require('../../config/prisma');
const { NOTIFICATION_READ_FILTERS } = require('../../constants/notifications');
const { emitAllNotificationsRead, emitNotificationRead } = require('../../realtime/socket');
const HttpError = require('../../utils/http-error');
const { serializeNotification } = require('./notification.serializer');

function buildNotificationFilters(query, userId = null) {
  const where = {};

  if (query.userId && !userId) {
    where.userId = query.userId;
  }

  if (userId) {
    where.userId = userId;
  }

  if (query.type) {
    where.type = query.type;
  }

  if (query.read === NOTIFICATION_READ_FILTERS.UNREAD) {
    where.readAt = null;
  }

  if (query.read === NOTIFICATION_READ_FILTERS.READ) {
    where.readAt = {
      not: null
    };
  }

  return where;
}

async function createForUser(client, payload) {
  if (!payload.userId) {
    return null;
  }

  const notification = await client.notification.create({
    data: {
      userId: payload.userId,
      type: payload.type,
      title: payload.title,
      message: payload.message,
      referenceType: payload.referenceType || null,
      referenceId: payload.referenceId || null,
      outboxEvent: {
        create: {}
      }
    }
  });

  return notification;
}

async function createManyForUsers(client, notifications) {
  const seen = new Set();
  const normalized = notifications.filter((notification) => {
    const key = `${notification.userId}:${notification.type}:${notification.referenceType || ''}:${notification.referenceId || ''}`;

    if (!notification.userId || seen.has(key)) {
      return false;
    }

    seen.add(key);
    return true;
  });

  return Promise.all(normalized.map((notification) => createForUser(client, notification)));
}

async function listMine(auth, query) {
  const page = query.page || 1;
  const limit = query.limit || 20;
  const where = buildNotificationFilters(query, auth.userId);

  const allWhere = buildNotificationFilters({ ...query, read: 'ALL' }, auth.userId);
  const [total, notifications, all, unread] = await prisma.$transaction(
    [
      prisma.notification.count({
        where
      }),
      prisma.notification.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * limit,
        take: limit,
        include: {
          user: {
            select: {
              id: true,
              name: true,
              email: true,
              verificationStatus: true
            }
          }
        }
      }),
      prisma.notification.count({ where: allWhere }),
      prisma.notification.count({ where: { ...allWhere, readAt: null } })
    ],
    { isolationLevel: 'RepeatableRead' }
  );

  return {
    items: notifications.map(serializeNotification),
    counts: { all, unread, read: all - unread },
    meta: {
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit)
    }
  };
}

async function list(query) {
  const page = query.page || 1;
  const limit = query.limit || 20;
  const where = buildNotificationFilters(query);

  const [total, notifications] = await prisma.$transaction([
    prisma.notification.count({
      where
    }),
    prisma.notification.findMany({
      where,
      orderBy: {
        createdAt: 'desc'
      },
      skip: (page - 1) * limit,
      take: limit,
      include: {
        user: {
          select: {
            id: true,
            name: true,
            email: true,
            verificationStatus: true
          }
        }
      }
    })
  ]);

  return {
    items: notifications.map(serializeNotification),
    meta: {
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit)
    }
  };
}

async function markRead(id, auth) {
  const existingNotification = await prisma.notification.findUnique({
    where: {
      id
    }
  });

  if (!existingNotification) {
    throw new HttpError(404, 'Notification not found');
  }

  if (existingNotification.userId !== auth.userId) {
    throw new HttpError(403, 'Notification access is not allowed');
  }

  if (existingNotification.readAt) return serializeNotification(existingNotification);
  const changed = await prisma.notification.updateMany({
    where: {
      id,
      readAt: null
    },
    data: {
      readAt: new Date()
    }
  });

  const notification = await prisma.notification.findUnique({ where: { id } });
  if (changed.count === 1) emitNotificationRead(notification);

  return serializeNotification(notification);
}

async function markAllRead(auth) {
  const readAt = new Date();
  const result = await prisma.notification.updateMany({
    where: {
      userId: auth.userId,
      readAt: null
    },
    data: {
      readAt
    }
  });

  emitAllNotificationsRead(auth.userId, {
    readAt,
    updatedCount: result.count
  });

  return {
    updatedCount: result.count
  };
}

module.exports = {
  createForUser,
  createManyForUsers,
  list,
  listMine,
  markAllRead,
  markRead
};
