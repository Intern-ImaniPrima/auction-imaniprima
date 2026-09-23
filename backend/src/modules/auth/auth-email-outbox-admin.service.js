const prisma = require('../../config/prisma');
const { AUTH_EMAIL_OUTBOX_STATUSES, AUTH_EMAIL_PURPOSES } = require('../../constants/auth-email');
const {
  authEmailOutboxAdminSelect,
  serializeAuthEmailOutboxEvent
} = require('./auth-email-outbox-admin.serializer');

function emptyCounts(values) {
  return Object.fromEntries(values.map((value) => [value, 0]));
}

function mapGroupedCounts(rows, initialCounts) {
  const counts = { ...initialCounts };

  rows.forEach((row) => {
    counts[row.status || row.purpose] = row._count?._all || 0;
  });

  return counts;
}

async function getMetrics(now = new Date()) {
  if (!(now instanceof Date) || Number.isNaN(now.getTime())) {
    throw new TypeError('now must be a valid Date');
  }

  const [
    groupedStatusCounts,
    groupedPurposeCounts,
    duePending,
    expiredPending,
    oldestPending,
    oldestProcessing,
    oldestFailed,
    latestSent
  ] = await prisma.$transaction([
    prisma.authEmailOutboxEvent.groupBy({
      by: ['status'],
      _count: {
        _all: true
      }
    }),
    prisma.authEmailOutboxEvent.groupBy({
      by: ['purpose'],
      _count: {
        _all: true
      }
    }),
    prisma.authEmailOutboxEvent.count({
      where: {
        status: AUTH_EMAIL_OUTBOX_STATUSES.PENDING,
        availableAt: {
          lte: now
        },
        expiresAt: {
          gt: now
        }
      }
    }),
    prisma.authEmailOutboxEvent.count({
      where: {
        status: AUTH_EMAIL_OUTBOX_STATUSES.PENDING,
        expiresAt: {
          lte: now
        }
      }
    }),
    prisma.authEmailOutboxEvent.findFirst({
      where: {
        status: AUTH_EMAIL_OUTBOX_STATUSES.PENDING
      },
      orderBy: {
        createdAt: 'asc'
      },
      select: {
        createdAt: true
      }
    }),
    prisma.authEmailOutboxEvent.findFirst({
      where: {
        status: AUTH_EMAIL_OUTBOX_STATUSES.PROCESSING
      },
      orderBy: {
        lockedAt: 'asc'
      },
      select: {
        lockedAt: true
      }
    }),
    prisma.authEmailOutboxEvent.findFirst({
      where: {
        status: AUTH_EMAIL_OUTBOX_STATUSES.FAILED
      },
      orderBy: {
        updatedAt: 'asc'
      },
      select: {
        updatedAt: true
      }
    }),
    prisma.authEmailOutboxEvent.findFirst({
      where: {
        status: AUTH_EMAIL_OUTBOX_STATUSES.SENT
      },
      orderBy: {
        sentAt: 'desc'
      },
      select: {
        sentAt: true
      }
    })
  ]);

  const byStatus = mapGroupedCounts(
    groupedStatusCounts,
    emptyCounts(Object.values(AUTH_EMAIL_OUTBOX_STATUSES))
  );
  const byPurpose = mapGroupedCounts(groupedPurposeCounts, emptyCounts(Object.values(AUTH_EMAIL_PURPOSES)));

  return {
    total: Object.values(byStatus).reduce((sum, count) => sum + count, 0),
    byStatus,
    byPurpose,
    duePending,
    expiredPending,
    oldestPendingAt: oldestPending?.createdAt || null,
    oldestProcessingLockedAt: oldestProcessing?.lockedAt || null,
    oldestFailedAt: oldestFailed?.updatedAt || null,
    lastSentAt: latestSent?.sentAt || null,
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

  if (query.purpose) {
    where.purpose = query.purpose;
  }

  if (query.userId) {
    where.userId = query.userId;
  }

  const [total, events] = await prisma.$transaction([
    prisma.authEmailOutboxEvent.count({ where }),
    prisma.authEmailOutboxEvent.findMany({
      where,
      orderBy: {
        createdAt: 'desc'
      },
      skip: (page - 1) * limit,
      take: limit,
      select: authEmailOutboxAdminSelect
    })
  ]);

  return {
    items: events.map(serializeAuthEmailOutboxEvent),
    meta: {
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit)
    }
  };
}

module.exports = {
  getMetrics,
  listEvents
};
