const prisma = require('../../config/prisma');
const { IDEMPOTENCY_OPERATIONS } = require('../../constants/idempotency');
const { PAYMENT_SIMULATION_MODES } = require('../../constants/payments');
const HttpError = require('../../utils/http-error');
const { isAdmin } = require('../../utils/authorization');
const idempotencyService = require('../idempotency/idempotency.service');
const { assertBuyerRole } = require('../marketplace-config/marketplace-policy.service');
const { orderInclude, serializeOrder } = require('../orders/order.serializer');
const paymentService = require('../payments/payment.service');
const { cancelOrderGroup } = require('./order-group-lifecycle');

function serializeOrderGroup(group) {
  return {
    id: group.id,
    auctionId: group.auctionId,
    serviceRequestId: group.serviceRequestId,
    buyerId: group.buyerId,
    status: group.status,
    totalAmount: Number(group.totalAmount),
    currency: group.currency,
    bookingStartAt: group.bookingStartAt,
    bookingEndAt: group.bookingEndAt,
    paymentExpiresAt: group.paymentExpiresAt,
    confirmedAt: group.confirmedAt,
    cancelledAt: group.cancelledAt,
    createdAt: group.createdAt,
    title: group.auction?.title || null,
    orders: (group.orders || []).map((order) => ({
      ...serializeOrder(order),
      receiptNumber: order.payment?.receiptNumber || null
    }))
  };
}

// Only the Buyer and Admin see the whole group; each Seller sees just its own order.
async function load(id, auth, client = prisma) {
  const group = await client.orderGroup.findUnique({
    where: { id },
    include: {
      auction: { select: { title: true } },
      orders: { include: { ...orderInclude, payment: true }, orderBy: { amount: 'asc' } }
    }
  });
  if (!group || !(isAdmin(auth) || group.buyerId === auth.userId)) {
    throw new HttpError(404, 'Kelompok pesanan tidak ditemukan.');
  }
  return serializeOrderGroup(group);
}

async function getById(id, auth) {
  return load(id, auth);
}

async function settle(auth, id, idempotencyKey, operation, simulationMode, note = null) {
  try {
    return await idempotencyService.execute({
      userId: auth.userId,
      operation,
      key: idempotencyKey,
      payload: { orderGroupId: id, note },
      handler: async (tx) => {
        await paymentService.settleOrderGroup(tx, auth, id, simulationMode, note);
        return load(id, auth, tx);
      }
    });
  } catch (error) {
    if (error?.code === 'P2002') throw new HttpError(409, 'Kelompok pesanan ini sudah dibayar.');
    throw error;
  }
}

async function pay(auth, user, id, idempotencyKey) {
  assertBuyerRole(user);
  return settle(
    auth,
    id,
    idempotencyKey,
    IDEMPOTENCY_OPERATIONS.ORDER_GROUP_PAYMENT,
    PAYMENT_SIMULATION_MODES.WALLET
  );
}

async function markAsPaid(auth, id, payload, idempotencyKey) {
  if (!isAdmin(auth)) throw new HttpError(403, 'Anda tidak memiliki izin untuk melakukan tindakan ini.');
  return settle(
    auth,
    id,
    idempotencyKey,
    IDEMPOTENCY_OPERATIONS.ORDER_GROUP_MARK_AS_PAID,
    PAYMENT_SIMULATION_MODES.MARK_AS_PAID,
    payload.note || null
  );
}

async function cancel(id, auth, input = {}) {
  const reason = typeof input.reason === 'string' ? input.reason.trim() : '';
  if (isAdmin(auth) && reason.length < 10) {
    throw new HttpError(400, 'Admin wajib menulis alasan pembatalan minimal 10 karakter.');
  }
  return prisma.$transaction(async (tx) => {
    const current = await load(id, auth, tx);
    const cancelled = await cancelOrderGroup(tx, id, {
      actorId: auth.userId,
      actorRole: auth.roles[0],
      reason: isAdmin(auth) ? 'ADMIN_CANCEL' : 'MANUAL_CANCEL',
      note: reason || null
    });
    if (!cancelled) {
      throw new HttpError(
        409,
        current.status === 'CONFIRMED'
          ? 'Alokasi yang sudah dibayar tidak dapat dibatalkan melalui alur ini.'
          : 'Alokasi ini tidak lagi menunggu pembayaran.'
      );
    }
    return load(id, auth, tx);
  });
}

module.exports = { cancel, getById, markAsPaid, pay };
