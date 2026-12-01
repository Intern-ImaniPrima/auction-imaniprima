const prisma = require('../../config/prisma');
const { assignForReadiness } = require('../tracking/tracking-assignment.service');
const { releaseAvailability } = require('../availabilities/availability-release.service');
const { NOTIFICATION_TYPES } = require('../../constants/notifications');
const { ORDER_TIMELINE_EVENT_TYPES } = require('../../constants/order-timeline');
const { ORDER_STATUSES, ORDER_TYPES } = require('../../constants/orders');
const ROLES = require('../../constants/roles');
const { PAYMENT_TARGET_TYPES } = require('../../constants/payments');
const { assertCompletionWindow } = require('../../utils/completion-window');
const HttpError = require('../../utils/http-error');
const { isAdmin } = require('../../utils/authorization');
const notificationService = require('../notifications/notification.service');
const { cancelOrderGroup } = require('../order-groups/order-group-lifecycle');
const { refundDeposit } = require('../payments/deposit-refund.service');
const {
  serializeOrderTimelineEvent,
  timelineInclude
} = require('../order-timeline/order-timeline.serializer');
const orderTimelineService = require('../order-timeline/order-timeline.service');
const { orderInclude, serializeOrder } = require('./order.serializer');
const orderWorkspaceService = require('./order-workspace.service');

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const CANCELLABLE_ORDER_STATUSES = [ORDER_STATUSES.PENDING_PAYMENT];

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
    throw new HttpError(
      409,
      'Hanya pesanan yang belum dibayar dapat dibatalkan. Pesanan berbayar tidak dapat dibatalkan melalui alur ini.'
    );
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
  if (existingOrder.orderGroupId) {
    // Cancelling one share cancels every Seller's share, so it follows the group route: only the
    // Buyer who made the award or an Admin, never one of the Sellers.
    if (!isAdmin(auth) && existingOrder.buyerId !== auth.userId) {
      throw new HttpError(
        403,
        'Hanya Buyer pemilik alokasi atau Admin yang dapat membatalkan pesanan beberapa Seller.'
      );
    }
    // One Seller's share of an unpaid multi-Seller award cannot be dropped alone.
    const order = await prisma.$transaction(async (tx) => {
      const cancelled = await cancelOrderGroup(tx, existingOrder.orderGroupId, {
        actorId: auth.userId,
        actorRole: auth.roles[0],
        reason: isAdmin(auth) ? 'ADMIN_CANCEL' : 'MANUAL_CANCEL',
        note: cancellationReason || null,
        now: cancelledAt
      });
      if (!cancelled) {
        throw new HttpError(
          409,
          'Hanya pesanan yang belum dibayar dapat dibatalkan. Pesanan berbayar tidak dapat dibatalkan melalui alur ini.'
        );
      }
      return tx.order.findUnique({ where: { id }, include: orderInclude });
    });
    return serializeOrder(order);
  }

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
      throw new HttpError(
        409,
        'Hanya pesanan yang belum dibayar dapat dibatalkan. Pesanan berbayar tidak dapat dibatalkan melalui alur ini.'
      );
    }

    let availabilityReleased = false;

    if (existingOrder.availabilityId) {
      const release = await releaseAvailability(tx, existingOrder.availabilityId);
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

  const completionMessage = `Auction order ${existingOrder.id} sudah ditandai selesai. Catatan pemenuhan: ${completionNote}`;

  const order = await prisma.$transaction(async (tx) => {
    if (existingOrder.orderGroupId) {
      await tx.$queryRaw`SELECT id FROM order_groups WHERE id = CAST(${existingOrder.orderGroupId} AS uuid) FOR UPDATE`;
    }
    await tx.$queryRaw`SELECT id FROM orders WHERE id = CAST(${id} AS uuid) FOR UPDATE`;
    const current = await tx.order.findUnique({ where: { id }, include: orderInclude });
    if (!current) throw new HttpError(404, 'Order not found');
    assertCanCompleteOrder(auth, current);
    if (current.status !== ORDER_STATUSES.CONFIRMED) {
      throw new HttpError(409, 'Only confirmed orders can be completed');
    }
    const completedAt = new Date();
    assertCompletionWindow({
      allowEarlyCompletion: isAdmin(auth),
      scheduledStartAt: current.bookingStartAt,
      scheduledEndAt: current.bookingEndAt,
      now: completedAt,
      subject: 'Auction order'
    });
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

    if (completedOrder.orderGroupId) {
      const unfinished = await tx.order.count({
        where: { orderGroupId: completedOrder.orderGroupId, status: { not: ORDER_STATUSES.COMPLETED } }
      });
      if (unfinished === 0) {
        await tx.orderGroup.updateMany({
          where: { id: completedOrder.orderGroupId, status: ORDER_STATUSES.CONFIRMED },
          data: { status: ORDER_STATUSES.COMPLETED }
        });
      }
    }

    const depositNote = await refundDeposit(
      tx,
      PAYMENT_TARGET_TYPES.AUCTION_ORDER,
      completedOrder,
      completedAt
    );

    await orderTimelineService.recordStatusChanged(tx, {
      targetType: PAYMENT_TARGET_TYPES.AUCTION_ORDER,
      targetId: completedOrder.id,
      actorId: auth.userId,
      eventType: ORDER_TIMELINE_EVENT_TYPES.COMPLETED,
      fromStatus: ORDER_STATUSES.CONFIRMED,
      toStatus: ORDER_STATUSES.COMPLETED,
      occurredAt: completedAt,
      title: 'Auction order selesai',
      message: depositNote ? `${completionMessage} ${depositNote}` : completionMessage,
      metadata: {
        reason: isAdmin(auth) ? 'ADMIN_COMPLETION' : 'SELLER_COMPLETION',
        completionNote,
        ...(depositNote ? { depositRefundedAmount: completedOrder.depositAmount.toString() } : {})
      }
    });

    await notificationService.createManyForUsers(tx, [
      {
        userId: completedOrder.buyerId,
        type: NOTIFICATION_TYPES.ORDER_COMPLETED,
        title: 'Auction order selesai',
        message: depositNote ? `${completionMessage} ${depositNote}` : completionMessage,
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

    return depositNote ? tx.order.findUnique({ where: { id }, include: orderInclude }) : completedOrder;
  });

  return serializeOrder(order);
}

async function acknowledge(id, auth, input = {}) {
  const note = typeof input.note === 'string' ? input.note.trim() : '';
  if (note.length > 500) throw new HttpError(400, 'Readiness note must not exceed 500 characters');
  const order = await prisma.$transaction(async (tx) => {
    const existing = await tx.order.findUnique({ where: { id }, include: orderInclude });
    if (!existing) throw new HttpError(404, 'Order not found');
    if (existing.vendorId !== auth.userId || !auth.roles.includes(ROLES.VENDOR)) {
      throw new HttpError(403, 'Only the assigned seller can confirm readiness');
    }
    if (existing.orderType !== ORDER_TYPES.REVERSE_AUCTION || existing.status !== ORDER_STATUSES.CONFIRMED) {
      throw new HttpError(409, 'Only paid and confirmed reverse orders can be acknowledged');
    }
    await assignForReadiness(
      tx,
      auth,
      { targetType: 'AUCTION_ORDER', targetId: id },
      input.trackingUnitIds,
      existing
    );
    if (existing.sellerAcknowledgedAt) return existing;
    const acknowledgedAt = new Date();
    const updated = await tx.order.updateMany({
      where: { id, vendorId: auth.userId, status: ORDER_STATUSES.CONFIRMED, sellerAcknowledgedAt: null },
      data: { sellerAcknowledgedAt: acknowledgedAt, sellerAcknowledgementNote: note || null }
    });
    if (updated.count === 1) {
      await orderTimelineService.createEvent(tx, {
        targetType: PAYMENT_TARGET_TYPES.AUCTION_ORDER,
        targetId: id,
        actorId: auth.userId,
        eventType: ORDER_TIMELINE_EVENT_TYPES.STATUS_CHANGED,
        title: 'Seller mengonfirmasi kesiapan',
        message: note || 'Seller siap memenuhi penawaran sesuai jadwal dan spesifikasi yang disepakati.',
        occurredAt: acknowledgedAt,
        metadata: { reason: 'SELLER_ACKNOWLEDGED' }
      });
      await notificationService.createManyForUsers(
        tx,
        [existing.buyerId, existing.vendorId].map((userId) => ({
          userId,
          type: NOTIFICATION_TYPES.ORDER_ACKNOWLEDGED,
          title: 'Seller siap memenuhi pesanan',
          message: 'Kesiapan pesanan lelang telah dikonfirmasi oleh Seller terpilih.',
          referenceType: 'AUCTION_ORDER',
          referenceId: id
        }))
      );
    }
    const current = await tx.order.findUnique({ where: { id }, include: orderInclude });
    if (!current || current.vendorId !== auth.userId || current.status !== ORDER_STATUSES.CONFIRMED) {
      throw new HttpError(409, 'Order status has changed; reload the order');
    }
    return current;
  });
  return serializeOrder(order);
}

module.exports = {
  acknowledge,
  cancel,
  complete,
  getById,
  listTimeline,
  list,
  listMine,
  listWorkspace
};
