const prisma = require('../../config/prisma');
const { AVAILABILITY_STATUSES } = require('../../constants/assets');
const { NOTIFICATION_TYPES } = require('../../constants/notifications');
const { ORDER_TIMELINE_EVENT_TYPES } = require('../../constants/order-timeline');
const { ORDER_STATUSES } = require('../../constants/orders');
const { PAYMENT_TARGET_TYPES } = require('../../constants/payments');
const HttpError = require('../../utils/http-error');
const { isAdmin } = require('../assets/asset.service');
const notificationService = require('../notifications/notification.service');
const { serializeOrderTimelineEvent, timelineInclude } = require('../order-timeline/order-timeline.serializer');
const orderTimelineService = require('../order-timeline/order-timeline.service');
const { orderInclude, serializeOrder } = require('./order.serializer');

function assertCanViewOrder(auth, order) {
  if (isAdmin(auth) || order.buyerId === auth.userId || order.vendorId === auth.userId) {
    return;
  }

  throw new HttpError(403, 'Order access is not allowed');
}

function buildOrderFilters(query) {
  const where = {};

  if (query.status) {
    where.status = query.status;
  }

  if (query.orderType) {
    where.orderType = query.orderType;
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

async function cancel(id, auth) {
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

  if (existingOrder.status !== ORDER_STATUSES.PENDING_PAYMENT) {
    throw new HttpError(409, 'Only pending payment orders can be cancelled');
  }

  const cancelledAt = new Date();
  const order = await prisma.$transaction(async (tx) => {
    const statusUpdate = await tx.order.updateMany({
      where: {
        id,
        status: ORDER_STATUSES.PENDING_PAYMENT
      },
      data: {
        status: ORDER_STATUSES.CANCELLED,
        cancelledAt
      }
    });

    if (statusUpdate.count !== 1) {
      throw new HttpError(409, 'Only pending payment orders can be cancelled');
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
      fromStatus: ORDER_STATUSES.PENDING_PAYMENT,
      toStatus: ORDER_STATUSES.CANCELLED,
      occurredAt: cancelledAt,
      title: 'Auction order dibatalkan',
      message: `Auction order ${cancelledOrder.id} dibatalkan sebelum pembayaran.`,
      metadata: {
        reason: 'MANUAL_CANCEL',
        availabilityReleased
      }
    });

    await notificationService.createManyForUsers(tx, [
      {
        userId: cancelledOrder.buyerId,
        type: NOTIFICATION_TYPES.ORDER_CANCELLED,
        title: 'Auction order dibatalkan',
        message: `Auction order ${cancelledOrder.id} dibatalkan sebelum pembayaran.`,
        referenceType: cancelledOrder.orderType,
        referenceId: cancelledOrder.id
      },
      {
        userId: cancelledOrder.vendorId,
        type: NOTIFICATION_TYPES.ORDER_CANCELLED,
        title: 'Auction order dibatalkan',
        message: `Auction order ${cancelledOrder.id} dibatalkan sebelum pembayaran.`,
        referenceType: cancelledOrder.orderType,
        referenceId: cancelledOrder.id
      }
    ]);

    return cancelledOrder;
  });

  return serializeOrder(order);
}

async function complete(id, auth) {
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

  if (existingOrder.status !== ORDER_STATUSES.CONFIRMED) {
    throw new HttpError(409, 'Only confirmed orders can be completed');
  }

  const completedAt = new Date();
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
      message: `Auction order ${completedOrder.id} sudah ditandai selesai.`
    });

    await notificationService.createManyForUsers(tx, [
      {
        userId: completedOrder.buyerId,
        type: NOTIFICATION_TYPES.ORDER_COMPLETED,
        title: 'Auction order selesai',
        message: `Auction order ${completedOrder.id} sudah ditandai selesai.`,
        referenceType: completedOrder.orderType,
        referenceId: completedOrder.id
      },
      {
        userId: completedOrder.vendorId,
        type: NOTIFICATION_TYPES.ORDER_COMPLETED,
        title: 'Auction order selesai',
        message: `Auction order ${completedOrder.id} sudah ditandai selesai.`,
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
  listMine
};
