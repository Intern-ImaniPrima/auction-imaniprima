const { Prisma } = require('@prisma/client');
const prisma = require('../../config/prisma');
const { NOTIFICATION_TYPES } = require('../../constants/notifications');
const { ORDER_STATUSES, ORDER_TYPES } = require('../../constants/orders');
const { ORDER_TIMELINE_EVENT_TYPES } = require('../../constants/order-timeline');
const {
  PAYMENT_SIMULATION_MODES,
  PAYMENT_STATUSES,
  PAYMENT_TARGET_TYPES
} = require('../../constants/payments');
const { WALLET_TRANSACTION_STATUSES, WALLET_TRANSACTION_TYPES } = require('../../constants/wallets');
const HttpError = require('../../utils/http-error');
const { isMoney } = require('../../utils/money');
const { isRetryableTransactionError } = require('../../utils/transaction-lock');
const { releaseAvailability } = require('../availabilities/availability-release.service');
const { reserveReverseOfferRange } = require('../availabilities/availability-reservation.service');
const {
  assertBookingActors,
  assertListingCommitment
} = require('../marketplace-config/booking-eligibility.service');
const notificationService = require('../notifications/notification.service');
const orderTimelineService = require('../order-timeline/order-timeline.service');
const { orderInclude, serializeOrder } = require('./order.serializer');
const { assertTrackingReschedule } = require('../tracking/tracking-schedule');

// A paid Reverse order may move to another schedule only when both parties agree. The order is one
// agreed package, so the proposer states the package price for the new schedule (unchanged by
// default) and the other party accepts or rejects both together. The difference is settled in the
// simulated wallet; the original payment receipt and the deposit are never rewritten.

const CHANGE_STATUSES = Object.freeze({
  PENDING: 'PENDING',
  ACCEPTED: 'ACCEPTED',
  REJECTED: 'REJECTED',
  WITHDRAWN: 'WITHDRAWN'
});

function money(value) {
  return new Prisma.Decimal(value ?? 0);
}

async function changeTransaction(operation) {
  try {
    return await prisma.$transaction(operation);
  } catch (error) {
    if (isRetryableTransactionError(error)) {
      throw new HttpError(409, 'Pesanan sedang diperbarui. Muat ulang dan coba kembali.');
    }
    throw error;
  }
}

function partyOf(order, auth) {
  if (order.buyerId === auth.userId) return 'BUYER';
  if (order.vendorId === auth.userId) return 'SELLER';
  return null;
}

async function loadOrder(client, id) {
  const order = await client.order.findUnique({
    where: { id },
    include: { asset: true, availability: true }
  });
  if (!order) throw new HttpError(404, 'Pesanan tidak ditemukan.');
  return order;
}

async function lockOrder(tx, id) {
  await tx.$queryRaw`SELECT "id" FROM "orders" WHERE "id" = CAST(${id} AS uuid) FOR UPDATE`;
  return loadOrder(tx, id);
}

function assertChangeable(order, now) {
  if (order.orderType !== ORDER_TYPES.REVERSE_AUCTION || !order.assetId) {
    throw new HttpError(409, 'Perubahan jadwal hanya tersedia untuk pesanan lelang balik.');
  }
  if (order.orderGroupId) {
    throw new HttpError(
      409,
      'Pesanan ini bagian dari alokasi beberapa Seller. Perubahan jadwal alokasi belum tersedia.'
    );
  }
  if (order.availability?.quantityPeriods) {
    throw new HttpError(409, 'Pesanan dengan jumlah berbeda per periode tidak dapat dipindah jadwalnya.');
  }
  if (order.status !== ORDER_STATUSES.CONFIRMED) {
    throw new HttpError(409, 'Jadwal hanya dapat diubah untuk pesanan yang sudah dibayar.');
  }
  if (order.bookingStartAt <= now) {
    throw new HttpError(409, 'Layanan sudah dimulai, jadi jadwal tidak dapat diubah lagi.');
  }
}

// Frees the current hold and reserves the new interval through the same boundary as an award
// (conflicts, operating hours, pooled stock, buffers). The caller's transaction rolls back both.
async function moveReservation(tx, order, startAt, endAt) {
  await assertListingCommitment(tx, order.assetId, true);
  await releaseAvailability(tx, order.availabilityId, { movingOrderId: order.id });
  const asset = await tx.asset.findUnique({ where: { id: order.assetId } });
  const reserved = await reserveReverseOfferRange(
    tx,
    asset,
    startAt,
    endAt,
    order.currency,
    order.quantity ?? 1,
    null
  );
  await assertTrackingReschedule(
    tx,
    { targetType: 'AUCTION_ORDER', targetId: order.id },
    {
      ...order,
      bookingStartAt: startAt,
      bookingEndAt: endAt,
      availability: reserved
    }
  );
  return reserved;
}

const DRY_RUN = Symbol('order-change-dry-run');

// Tells the proposer now, not at acceptance, when the new schedule cannot be reserved.
async function assertMovable(order, startAt, endAt) {
  try {
    await changeTransaction(async (tx) => {
      await assertListingCommitment(tx, order.assetId, true);
      const current = await lockOrder(tx, order.id);
      assertChangeable(current, new Date());
      await moveReservation(tx, current, startAt, endAt);
      throw DRY_RUN;
    });
  } catch (error) {
    if (error !== DRY_RUN) throw error;
  }
}

function sameSnapshot(order, previous) {
  return (
    +order.bookingStartAt === +previous.startAt &&
    +order.bookingEndAt === +previous.endAt &&
    money(order.amount).eq(previous.amount)
  );
}

async function propose(id, auth, payload) {
  const now = new Date();
  const { startAt, endAt } = payload;
  const order = await loadOrder(prisma, id);
  const party = partyOf(order, auth);
  if (!party) throw new HttpError(404, 'Pesanan tidak ditemukan.');
  assertChangeable(order, now);
  if (startAt <= now) throw new HttpError(400, 'Waktu mulai baru harus di masa depan.');
  const amount = payload.amount === undefined ? money(order.amount) : money(payload.amount);
  if (!amount.gt(0) || !isMoney(amount)) throw new HttpError(400, 'Harga paket baru tidak valid.');
  if (+startAt === +order.bookingStartAt && +endAt === +order.bookingEndAt) {
    throw new HttpError(400, 'Jadwal baru sama dengan jadwal sekarang.');
  }
  await assertMovable(order, startAt, endAt);

  try {
    const request = await changeTransaction(async (tx) => {
      const current = await lockOrder(tx, id);
      assertChangeable(current, new Date());
      if (
        !sameSnapshot(current, {
          startAt: order.bookingStartAt,
          endAt: order.bookingEndAt,
          amount: order.amount
        })
      ) {
        throw new HttpError(409, 'Pesanan sudah berubah. Muat ulang sebelum mengajukan jadwal lain.');
      }
      const created = await tx.orderChangeRequest.create({
        data: {
          orderId: order.id,
          proposedById: auth.userId,
          previousStartAt: order.bookingStartAt,
          previousEndAt: order.bookingEndAt,
          previousAmount: order.amount,
          proposedStartAt: startAt,
          proposedEndAt: endAt,
          proposedAmount: amount,
          note: payload.note || null
        }
      });
      await notificationService.createForUser(tx, {
        userId: party === 'BUYER' ? order.vendorId : order.buyerId,
        type: NOTIFICATION_TYPES.RENTAL_CHANGE_PROPOSED,
        title: 'Pengajuan perubahan jadwal',
        message: `${party === 'BUYER' ? 'Buyer' : 'Seller'} mengajukan jadwal baru untuk pesanan ${order.asset?.name || 'lelang balik'}. Pesanan tetap seperti semula sampai Anda menerima.`,
        referenceType: order.orderType,
        referenceId: order.id
      });
      return created;
    });
    return serializeChange(request);
  } catch (error) {
    if (error?.code === 'P2002') {
      throw new HttpError(409, 'Masih ada pengajuan perubahan yang belum dijawab untuk pesanan ini.');
    }
    throw error;
  }
}

async function lockPending(tx, orderId, requestId) {
  const order = await lockOrder(tx, orderId);
  const request = await tx.orderChangeRequest.findUnique({ where: { id: requestId } });
  if (!request || request.orderId !== orderId) {
    throw new HttpError(404, 'Pengajuan perubahan tidak ditemukan.');
  }
  if (request.status !== CHANGE_STATUSES.PENDING) {
    throw new HttpError(409, 'Pengajuan ini sudah dijawab atau ditarik.');
  }
  return { order, request };
}

// A higher package price is taken from the Buyer's wallet, a lower one returned to it. A payment
// an Admin marked as paid outside the wallet records the difference without moving wallet money.
async function settleDifference(tx, order, difference) {
  if (difference.eq(0)) return 'Harga paket tidak berubah.';
  const label = `${order.currency} ${Number(difference.abs())}`;
  const payment = await tx.payment.findFirst({
    where: { orderId: order.id, status: PAYMENT_STATUSES.SUCCEEDED }
  });
  if (payment?.simulationMode !== PAYMENT_SIMULATION_MODES.WALLET || !payment.walletId) {
    return `Selisih ${label} dicatat untuk diselesaikan di luar wallet.`;
  }
  let wallet;
  if (difference.gt(0)) {
    const debited = await tx.wallet.updateMany({
      where: { id: payment.walletId, balance: { gte: difference } },
      data: { balance: { decrement: difference } }
    });
    if (debited.count !== 1) {
      throw new HttpError(
        409,
        `Saldo wallet Buyer kurang untuk selisih ${label}. Isi saldo lalu terima pengajuan lagi.`
      );
    }
    wallet = await tx.wallet.findUnique({ where: { id: payment.walletId } });
  } else {
    wallet = await tx.wallet.update({
      where: { id: payment.walletId },
      data: { balance: { increment: difference.abs() } }
    });
  }
  await tx.walletTransaction.create({
    data: {
      walletId: wallet.id,
      userId: order.buyerId,
      paymentId: payment.id,
      type: difference.gt(0) ? WALLET_TRANSACTION_TYPES.PAYMENT : WALLET_TRANSACTION_TYPES.REFUND,
      status: WALLET_TRANSACTION_STATUSES.SUCCEEDED,
      amount: difference.abs(),
      currency: order.currency,
      balanceBefore: money(wallet.balance).add(difference),
      balanceAfter: wallet.balance,
      description: difference.gt(0)
        ? 'Selisih perubahan jadwal pesanan'
        : 'Pengembalian selisih perubahan jadwal pesanan',
      referenceType: PAYMENT_TARGET_TYPES.AUCTION_ORDER,
      referenceId: order.id
    }
  });
  return difference.gt(0)
    ? `Selisih ${label} dibayar dari wallet Buyer.`
    : `Selisih ${label} dikembalikan ke wallet Buyer.`;
}

// Moves the reservation, settles the difference and updates the order in one transaction: any
// refusal (schedule taken, wallet short, KYC) leaves the original order untouched.
async function accept(id, requestId, auth, payload = {}) {
  const result = await changeTransaction(async (tx) => {
    const initial = await loadOrder(tx, id);
    if (!partyOf(initial, auth)) throw new HttpError(404, 'Pesanan tidak ditemukan.');
    // Same lock order as an award and the rental change: resource first, then the paid order.
    if (initial.assetId) await assertListingCommitment(tx, initial.assetId, true);
    const { order, request } = await lockPending(tx, id, requestId);
    const now = new Date();
    if (request.proposedById === auth.userId) {
      throw new HttpError(403, 'Pengajuan harus diterima oleh pihak lain dalam pesanan.');
    }
    assertChangeable(order, now);
    if (request.proposedStartAt <= now) {
      throw new HttpError(409, 'Waktu mulai yang diajukan sudah lewat. Ajukan jadwal lain.');
    }
    if (
      !sameSnapshot(order, {
        startAt: request.previousStartAt,
        endAt: request.previousEndAt,
        amount: request.previousAmount
      })
    ) {
      throw new HttpError(409, 'Pesanan sudah berubah sejak pengajuan dibuat. Ajukan jadwal lagi.');
    }
    await assertBookingActors(
      tx,
      order.buyerId,
      order.vendorId,
      money(request.proposedAmount).add(order.depositAmount ?? 0),
      order.currency
    );
    const reserved = await moveReservation(tx, order, request.proposedStartAt, request.proposedEndAt);
    const difference = money(request.proposedAmount).sub(request.previousAmount);
    const settlement = await settleDifference(tx, order, difference);

    // Accepted first: the database only lets the frozen schedule change to match an accepted request.
    const answered = await tx.orderChangeRequest.update({
      where: { id: requestId },
      data: {
        status: CHANGE_STATUSES.ACCEPTED,
        respondedById: auth.userId,
        respondedAt: now,
        responseNote: payload.note || null
      }
    });
    await tx.order.update({
      where: { id },
      data: {
        bookingStartAt: request.proposedStartAt,
        bookingEndAt: request.proposedEndAt,
        unitPriceAmount: request.proposedAmount,
        amount: request.proposedAmount,
        availabilityId: reserved.id
      }
    });
    const message = `Jadwal diubah atas persetujuan kedua pihak. ${settlement}`;
    await orderTimelineService.recordStatusChanged(tx, {
      targetType: PAYMENT_TARGET_TYPES.AUCTION_ORDER,
      targetId: id,
      actorId: auth.userId,
      eventType: ORDER_TIMELINE_EVENT_TYPES.STATUS_CHANGED,
      fromStatus: ORDER_STATUSES.CONFIRMED,
      toStatus: ORDER_STATUSES.CONFIRMED,
      occurredAt: now,
      title: 'Jadwal pesanan diubah',
      message,
      metadata: {
        changeRequestId: requestId,
        previousStartAt: request.previousStartAt.toISOString(),
        previousEndAt: request.previousEndAt.toISOString(),
        previousAmount: request.previousAmount.toString(),
        bookingStartAt: request.proposedStartAt.toISOString(),
        bookingEndAt: request.proposedEndAt.toISOString(),
        amount: request.proposedAmount.toString(),
        difference: difference.toString()
      }
    });
    await notificationService.createForUser(tx, {
      userId: request.proposedById,
      type: NOTIFICATION_TYPES.RENTAL_CHANGE_ANSWERED,
      title: 'Perubahan jadwal diterima',
      message,
      referenceType: order.orderType,
      referenceId: id
    });
    return answered;
  });
  return serializeChange(result);
}

async function answerWithoutChange(id, requestId, auth, payload, status) {
  const now = new Date();
  const result = await changeTransaction(async (tx) => {
    const { order, request } = await lockPending(tx, id, requestId);
    if (!partyOf(order, auth)) throw new HttpError(404, 'Pesanan tidak ditemukan.');
    const ownProposal = request.proposedById === auth.userId;
    if (status === CHANGE_STATUSES.REJECTED && ownProposal) {
      throw new HttpError(403, 'Tarik pengajuan Anda sendiri, bukan menolaknya.');
    }
    if (status === CHANGE_STATUSES.WITHDRAWN && !ownProposal) {
      throw new HttpError(403, 'Hanya pengaju yang dapat menarik pengajuan.');
    }
    const answered = await tx.orderChangeRequest.update({
      where: { id: requestId },
      data: { status, respondedById: auth.userId, respondedAt: now, responseNote: payload.note || null }
    });
    await notificationService.createForUser(tx, {
      userId: ownProposal
        ? order.buyerId === auth.userId
          ? order.vendorId
          : order.buyerId
        : request.proposedById,
      type: NOTIFICATION_TYPES.RENTAL_CHANGE_ANSWERED,
      title: ownProposal ? 'Pengajuan perubahan ditarik' : 'Perubahan jadwal ditolak',
      message: ownProposal
        ? 'Pengaju menarik perubahan jadwal. Pesanan tetap pada jadwal semula.'
        : 'Pengajuan perubahan jadwal ditolak. Pesanan tetap pada jadwal semula.',
      referenceType: order.orderType,
      referenceId: id
    });
    return answered;
  });
  return serializeChange(result);
}

function reject(id, requestId, auth, payload = {}) {
  return answerWithoutChange(id, requestId, auth, payload, CHANGE_STATUSES.REJECTED);
}

function withdraw(id, requestId, auth) {
  return answerWithoutChange(id, requestId, auth, {}, CHANGE_STATUSES.WITHDRAWN);
}

async function list(id, auth) {
  const order = await prisma.order.findUnique({ where: { id }, include: orderInclude });
  if (!order || !(partyOf(order, auth) || auth.roles?.includes('ADMIN'))) {
    throw new HttpError(404, 'Pesanan tidak ditemukan.');
  }
  const requests = await prisma.orderChangeRequest.findMany({
    where: { orderId: id },
    orderBy: { createdAt: 'desc' },
    take: 20
  });
  return { order: serializeOrder(order), items: requests.map(serializeChange) };
}

function serializeChange(request) {
  return {
    id: request.id,
    orderId: request.orderId,
    proposedById: request.proposedById,
    respondedById: request.respondedById,
    status: request.status,
    previousStartAt: request.previousStartAt,
    previousEndAt: request.previousEndAt,
    previousAmount: Number(request.previousAmount),
    proposedStartAt: request.proposedStartAt,
    proposedEndAt: request.proposedEndAt,
    proposedAmount: Number(request.proposedAmount),
    amountDifference: Number(money(request.proposedAmount).sub(request.previousAmount)),
    note: request.note,
    responseNote: request.responseNote,
    respondedAt: request.respondedAt,
    createdAt: request.createdAt
  };
}

module.exports = { accept, list, propose, reject, withdraw, CHANGE_STATUSES };
