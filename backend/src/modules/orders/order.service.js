const prisma = require('../../config/prisma');
const { AVAILABILITY_STATUSES } = require('../../constants/assets');
const { NOTIFICATION_TYPES } = require('../../constants/notifications');
const { ORDER_TIMELINE_EVENT_TYPES } = require('../../constants/order-timeline');
const { ORDER_STATUSES } = require('../../constants/orders');
const { PAYMENT_TARGET_TYPES } = require('../../constants/payments');
const { assertCompletionWindow } = require('../../utils/completion-window');
const HttpError = require('../../utils/http-error');
const { isAdmin } = require('../assets/asset.service');
const notificationService = require('../notifications/notification.service');
const {
  serializeOrderTimelineEvent,
  timelineInclude
} = require('../order-timeline/order-timeline.serializer');
const orderTimelineService = require('../order-timeline/order-timeline.service');
const { orderInclude, serializeOrder } = require('./order.serializer');
const orderWorkspaceService = require('./order-workspace.service');

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const CANCELLABLE_ORDER_STATUSES = [ORDER_STATUSES.PENDING_PAYMENT, ORDER_STATUSES.CONFIRMED];

function assertCanViewOrder(auth, order) {
  if (isAdmin(auth) || order.buyerId === auth.userId || order.vendorId === auth.userId) {
    return;
  }

  throw new HttpError(403, 'Order access is not allowed');
}

function assertCanCompleteOrder(auth, order) {
  if (isAdmin(auth) || order.vendorId === auth.userId) {
    return;
  }

  throw new HttpError(403, 'Only the seller or admin can complete an order');
}

function buildOrderFilters(query) {
  const where = {};

  if (query.status) {
    where.status = query.status;
  }

  if (query.orderType) {
    where.orderType = query.orderType;
  }

  if (query.search) {
    const containsSearch = {
      contains: query.search,
      mode: 'insensitive'
    };
    const searchFilters = [
      { notes: containsSearch },
      {
        buyer: {
          is: {
            OR: [{ name: containsSearch }, { email: containsSearch }]
          }
        }
      },
      {
        vendor: {
          is: {
            OR: [{ name: containsSearch }, { email: containsSearch }]
          }
        }
      },
      { auction: { is: { title: containsSearch } } },
      { asset: { is: { name: containsSearch } } },
      { serviceRequest: { is: { title: containsSearch } } }
    ];

    if (UUID_PATTERN.test(query.search)) {
      searchFilters.push(
        { id: query.search },
        { auctionId: query.search },
        { winningBidId: query.search },
        { buyerId: query.search },
        { vendorId: query.search },
        { assetId: query.search },
        { serviceRequestId: query.search }
      );
    }

    where.OR = searchFilters;
  }

  return where;
}

async function list(query) {
  const page = query.page || 1;
  const limit = query.limit || 20;
  const where = buildOrderFilters(query);

  const [total, orders] = await prisma.$transaction([
    prisma.order.count({
      where
    }),
    prisma.order.findMany({
      where,
      orderBy: {
        createdAt: 'desc'
      },
      skip: (page - 1) * limit,
      take: limit,
      include: orderInclude
    })
  ]);

  return {
    items: orders.map(serializeOrder),
    meta: {
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit)
    }
  };
}

async function listMine(auth, query) {
  const page = query.page || 1;
  const limit = query.limit || 20;
  const where = {
    ...buildOrderFilters(query),
    OR: [
      {
        buyerId: auth.userId
      },
      {
        vendorId: auth.userId
      }
    ]
  };

  const [total, orders] = await prisma.$transaction([
    prisma.order.count({
      where
    }),
    prisma.order.findMany({
      where,
      orderBy: {
        createdAt: 'desc'
      },
      skip: (page - 1) * limit,
      take: limit,
      include: orderInclude
    })
  ]);

  return {
    items: orders.map(serializeOrder),
    meta: {
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit)
    }
  };
}

async function listWorkspace(auth, query) {
  return orderWorkspaceService.list(auth, query);
}

async function getById(id, auth) {
  const order = await prisma.order.findUnique({
    where: {
      id
    },
    include: orderInclude
  });

  if (!order) {
    throw new HttpError(404, 'Order not found');
  }

  assertCanViewOrder(auth, order);

  return serializeOrder(order);
}

async function listTimeline(id, auth) {
  const order = await prisma.order.findUnique({
    where: {
      id
    },
    include: {
      timeline: timelineInclude
    }
  });

  if (!order) {
    throw new HttpError(404, 'Order not found');
  }

  assertCanViewOrder(auth, order);

  return order.timeline.map(serializeOrderTimelineEvent);
}

async function cancel(id, auth, input = {}) {
  const existingOrder = await prisma.order.findUnique({
    where: {
      id
    },
    include: orderInclude
  });

  if (!existingOrder) {
    throw new HttpError(404, 'Order not found');
  }

  assertCanViewOrder(auth, existingOrder);

  if (!CANCELLABLE_ORDER_STATUSES.includes(existingOrder.status)) {
    throw new HttpError(409, 'Only pending payment or confirmed orders can be cancelled');
  }

  const cancellationReason = typeof input.reason === 'string' ? input.reason.trim() : '';

  if (isAdmin(auth) && cancellationReason.length < 10) {
    throw new HttpError(400, 'Cancellation reason is required for admin actions');
  }

  const cancellationStage =
    existingOrder.status === ORDER_STATUSES.CONFIRMED ? 'setelah konfirmasi' : 'sebelum pembayaran';
  const cancellationMessage = `Auction order ${existingOrder.id} dibatalkan ${cancellationStage}.${
    cancellationReason ? ` Alasan pembatalan: ${cancellationReason}` : ''
  }`;

  const cancelledAt = new Date();
  const order = await prisma.$transaction(async (tx) => {
    const statusUpdate = await tx.order.updateMany({
      where: {
        id,
        status: existingOrder.status
      },
      data: {
        status: ORDER_STATUSES.CANCELLED,
        cancelledAt
      }
    });

    if (statusUpdate.count !== 1) {
      throw new HttpError(409, 'Only pending payment or confirmed orders can be cancelled');
    }

    let availabilityReleased = false;

    if (existingOrder.availabilityId) {
      const release = await tx.assetAvailability.updateMany({
        where: {
          id: existingOrder.availabilityId,
          status: AVAILABILITY_STATUSES.RESERVED
        },
        data: {
          status: AVAILABILITY_STATUSES.AVAILABLE
        }
      });
      availabilityReleased = release.count === 1;

      if (!availabilityReleased) {
        throw new HttpError(409, 'Order availability could not be released');
      }
    }

    const cancelledOrder = await tx.order.findUnique({
      where: {
        id
      },
      include: orderInclude
    });

    if (!cancelledOrder) {
      throw new HttpError(409, 'Order is no longer available');
    }

    await orderTimelineService.recordStatusChanged(tx, {
      targetType: PAYMENT_TARGET_TYPES.AUCTION_ORDER,
      targetId: cancelledOrder.id,
      actorId: auth.userId,
      eventType: ORDER_TIMELINE_EVENT_TYPES.CANCELLED,
      fromStatus: existingOrder.status,
      toStatus: ORDER_STATUSES.CANCELLED,
      occurredAt: cancelledAt,
      title: 'Auction order dibatalkan',
      message: cancellationMessage,
      metadata: {
        reason: isAdmin(auth) ? 'ADMIN_CANCEL' : 'MANUAL_CANCEL',
        cancellationReason: cancellationReason || null,
        availabilityReleased
      }
    });

    await notificationService.createManyForUsers(tx, [
      {
        userId: cancelledOrder.buyerId,
        type: NOTIFICATION_TYPES.ORDER_CANCELLED,
        title: 'Auction order dibatalkan',
        message: cancellationMessage,
        referenceType: cancelledOrder.orderType,
        referenceId: cancelledOrder.id
      },
      {
        userId: cancelledOrder.vendorId,
        type: NOTIFICATION_TYPES.ORDER_CANCELLED,
        title: 'Auction order dibatalkan',
        message: cancellationMessage,
        referenceType: cancelledOrder.orderType,
        referenceId: cancelledOrder.id
      }
    ]);

    return cancelledOrder;
  });

  return serializeOrder(order);
}

async function complete(id, auth, input = {}) {
  const existingOrder = await prisma.order.findUnique({
    where: {
      id
    },
    include: orderInclude
  });

  if (!existingOrder) {
    throw new HttpError(404, 'Order not found');
  }

  assertCanCompleteOrder(auth, existingOrder);

  if (existingOrder.status !== ORDER_STATUSES.CONFIRMED) {
    throw new HttpError(409, 'Only confirmed orders can be completed');
  }

  const completionNote = typeof input.completionNote === 'string' ? input.completionNote.trim() : '';

  if (completionNote.length < 10 || completionNote.length > 1000) {
    throw new HttpError(400, 'Completion note must be between 10 and 1000 characters');
  }

  const completedAt = new Date();
  assertCompletionWindow({
    allowEarlyCompletion: isAdmin(auth),
    scheduledEndAt: existingOrder.bookingEndAt,
    now: completedAt,
    subject: 'Auction order'
  });

  const completionMessage = `Auction order ${existingOrder.id} sudah ditandai selesai. Catatan pemenuhan: ${completionNote}`;

  const order = await prisma.$transaction(async (tx) => {
    const statusUpdate = await tx.order.updateMany({
      where: {
        id,
        status: ORDER_STATUSES.CONFIRMED
      },
      data: {
        status: ORDER_STATUSES.COMPLETED,
        completedAt
      }
    });

    if (statusUpdate.count !== 1) {
      throw new HttpError(409, 'Only confirmed orders can be completed');
    }

    const completedOrder = await tx.order.findUnique({
      where: {
        id
      },
      include: orderInclude
    });

    if (!completedOrder) {
      throw new HttpError(409, 'Order is no longer available');
    }

    await orderTimelineService.recordStatusChanged(tx, {
      targetType: PAYMENT_TARGET_TYPES.AUCTION_ORDER,
      targetId: completedOrder.id,
      actorId: auth.userId,
      eventType: ORDER_TIMELINE_EVENT_TYPES.COMPLETED,
      fromStatus: ORDER_STATUSES.CONFIRMED,
      toStatus: ORDER_STATUSES.COMPLETED,
      occurredAt: completedAt,
      title: 'Auction order selesai',
      message: completionMessage,
      metadata: {
        reason: isAdmin(auth) ? 'ADMIN_COMPLETION' : 'SELLER_COMPLETION',
        completionNote
      }
    });

    await notificationService.createManyForUsers(tx, [
      {
        userId: completedOrder.buyerId,
        type: NOTIFICATION_TYPES.ORDER_COMPLETED,
        title: 'Auction order selesai',
        message: completionMessage,
        referenceType: completedOrder.orderType,
        referenceId: completedOrder.id
      },
      {
        userId: completedOrder.vendorId,
        type: NOTIFICATION_TYPES.ORDER_COMPLETED,
        title: 'Auction order selesai',
        message: completionMessage,
        referenceType: completedOrder.orderType,
        referenceId: completedOrder.id
      }
    ]);

    return completedOrder;
  });

  return serializeOrder(order);
}

module.exports = {
  cancel,
  complete,
  getById,
  listTimeline,
  list,
  listMine,
  listWorkspace
};
