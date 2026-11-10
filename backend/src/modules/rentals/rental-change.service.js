const { Prisma } = require('@prisma/client');
const prisma = require('../../config/prisma');
const { NOTIFICATION_TYPES } = require('../../constants/notifications');
const { ORDER_TIMELINE_EVENT_TYPES } = require('../../constants/order-timeline');
const {
  PAYMENT_SIMULATION_MODES,
  PAYMENT_STATUSES,
  PAYMENT_TARGET_TYPES
} = require('../../constants/payments');
const { RENTAL_ORDER_STATUSES } = require('../../constants/rentals');
const { WALLET_TRANSACTION_STATUSES, WALLET_TRANSACTION_TYPES } = require('../../constants/wallets');
const HttpError = require('../../utils/http-error');
const notificationService = require('../notifications/notification.service');
const orderTimelineService = require('../order-timeline/order-timeline.service');
const { releaseAvailability } = require('../availabilities/availability-release.service');
const { reserveAvailabilityRange } = require('../availabilities/availability-reservation.service');
const {
  assertListingCommitment,
  assertBookingActors
} = require('../marketplace-config/booking-eligibility.service');
const { isRetryableTransactionError } = require('../../utils/transaction-lock');
const { specificationListingInclude } = require('../orders/order-specification.service');
const { calculateRentalPricing } = require('./rental-pricing.service');
const { rentalInclude, serializeRentalOrder } = require('./rental.serializer');
const { assertTrackingReschedule } = require('../tracking/tracking-schedule');

// A paid direct rental may move to another schedule only when both parties agree: one proposes,
// the other accepts or rejects, and a refusal or no answer keeps the original order. The new
// schedule is priced at the rate frozen in the booking, the difference is settled in the
// simulated wallet, and the original payment receipt is never rewritten.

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

function partyOf(rental, auth) {
  if (rental.buyerId === auth.userId) return 'BUYER';
  if (rental.vendorId === auth.userId) return 'SELLER';
  return null;
}

async function loadRental(client, id) {
  const rental = await client.rentalOrder.findUnique({
    where: { id },
    include: { asset: { include: specificationListingInclude } }
  });
  if (!rental) throw new HttpError(404, 'Pesanan tidak ditemukan.');
  return rental;
}

// Changes are for paid orders that have not started; once the rental is in use the original
// schedule stands.
function assertChangeable(rental, now) {
  if (rental.status !== RENTAL_ORDER_STATUSES.CONFIRMED) {
    throw new HttpError(409, 'Jadwal hanya dapat diubah untuk pesanan yang sudah dibayar.');
  }
  if (rental.bookingStartAt <= now) {
    throw new HttpError(409, 'Masa sewa sudah dimulai, jadi jadwal tidak dapat diubah lagi.');
  }
}

// The same price rule as a booking, at the rate frozen in this order.
function quote(rental, startAt, endAt) {
  return calculateRentalPricing(
    {
      startAt,
      endAt,
      priceAmount: rental.unitPriceAmount,
      asset: { ...rental.asset, category: { ...rental.asset.category, durationUnit: rental.durationUnit } }
    },
    { startAt, endAt, quantity: rental.quantity ?? 1 }
  );
}

// Frees the current slot and reserves the new one through the same reservation boundary as a
// booking (conflicts, operating hours, pooled stock). The caller's transaction rolls both back
// if anything after this fails.
async function moveReservation(tx, rental, startAt, endAt) {
  await assertListingCommitment(tx, rental.assetId);
  await releaseAvailability(tx, rental.availabilityId, { movingRentalOrderId: rental.id });
  const window = await tx.assetAvailability.findFirst({
    where: {
      assetId: rental.assetId,
      status: 'AVAILABLE',
      pooledReservation: false,
      startAt: { lte: startAt },
      endAt: { gte: endAt }
    },
    include: { asset: { include: specificationListingInclude } },
    orderBy: { startAt: 'asc' }
  });
  if (!window) {
    throw new HttpError(
      409,
      'Jadwal yang diajukan tidak tersedia di kalender Seller. Pesanan tetap pada jadwal semula.'
    );
  }
  const reserved = await reserveAvailabilityRange(
    tx,
    window,
    startAt,
    endAt,
    'Jadwal yang diajukan sudah dipesan orang lain. Pesanan tetap pada jadwal semula.',
    rental.quantity ?? 1
  );
  await assertTrackingReschedule(
    tx,
    { targetType: 'RENTAL_ORDER', targetId: rental.id },
    {
      ...rental,
      bookingStartAt: startAt,
      bookingEndAt: endAt,
      availability: reserved
    }
  );
  return reserved;
}

const DRY_RUN = Symbol('rental-change-dry-run');

// Tells the proposer now, not at acceptance, when the new schedule cannot be reserved.
async function assertMovable(rental, startAt, endAt) {
  try {
    await changeTransaction(async (tx) => {
      await assertListingCommitment(tx, rental.assetId);
      await tx.$queryRaw`SELECT "id" FROM "rental_orders" WHERE "id" = CAST(${rental.id} AS uuid) FOR UPDATE`;
      const current = await loadRental(tx, rental.id);
      assertChangeable(current, new Date());
      await moveReservation(tx, current, startAt, endAt);
      throw DRY_RUN;
    });
  } catch (error) {
    if (error !== DRY_RUN) throw error;
  }
}

async function propose(id, auth, payload) {
  const now = new Date();
  const startAt = payload.startAt;
  const endAt = payload.endAt;
  const rental = await loadRental(prisma, id);
  const party = partyOf(rental, auth);
  if (!party) throw new HttpError(404, 'Pesanan tidak ditemukan.');
  assertChangeable(rental, now);
  if (startAt <= now) throw new HttpError(400, 'Waktu mulai baru harus di masa depan.');
  if (+startAt === +rental.bookingStartAt && +endAt === +rental.bookingEndAt) {
    throw new HttpError(400, 'Jadwal baru sama dengan jadwal sekarang.');
  }
  const pricing = quote(rental, startAt, endAt);
  await assertMovable(rental, startAt, endAt);

  try {
    const request = await changeTransaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "rental_orders" WHERE "id" = CAST(${id} AS uuid) FOR UPDATE`;
      const current = await loadRental(tx, id);
      assertChangeable(current, new Date());
      if (
        +current.bookingStartAt !== +rental.bookingStartAt ||
        +current.bookingEndAt !== +rental.bookingEndAt ||
        !money(current.priceAmount).eq(rental.priceAmount)
      ) {
        throw new HttpError(409, 'Pesanan sudah berubah. Muat ulang sebelum mengajukan jadwal lain.');
      }
      const created = await tx.rentalChangeRequest.create({
        data: {
          rentalOrderId: rental.id,
          proposedById: auth.userId,
          previousStartAt: rental.bookingStartAt,
          previousEndAt: rental.bookingEndAt,
          previousPriceAmount: rental.priceAmount,
          proposedStartAt: startAt,
          proposedEndAt: endAt,
          proposedPriceAmount: pricing.totalPriceAmount,
          billableUnits: pricing.billableUnits,
          note: payload.note || null
        }
      });
      await notificationService.createForUser(tx, {
        userId: party === 'BUYER' ? rental.vendorId : rental.buyerId,
        type: NOTIFICATION_TYPES.RENTAL_CHANGE_PROPOSED,
        title: 'Pengajuan perubahan jadwal',
        message: `${party === 'BUYER' ? 'Buyer' : 'Seller'} mengajukan jadwal baru untuk ${rental.asset.name}. Pesanan tetap seperti semula sampai Anda menerima.`,
        referenceType: PAYMENT_TARGET_TYPES.RENTAL_ORDER,
        referenceId: rental.id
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

async function lockPending(tx, rentalId, requestId) {
  await tx.$queryRaw`SELECT "id" FROM "rental_orders" WHERE "id" = CAST(${rentalId} AS uuid) FOR UPDATE`;
  const request = await tx.rentalChangeRequest.findUnique({ where: { id: requestId } });
  if (!request || request.rentalOrderId !== rentalId) {
    throw new HttpError(404, 'Pengajuan perubahan tidak ditemukan.');
  }
  if (request.status !== CHANGE_STATUSES.PENDING) {
    throw new HttpError(409, 'Pengajuan ini sudah dijawab atau ditarik.');
  }
  return request;
}

// Moves the reservation, settles the difference in the wallet and updates the order, all in one
// transaction: any refusal (schedule taken, wallet short) leaves the original order untouched.
async function accept(id, requestId, auth, payload = {}) {
  const result = await changeTransaction(async (tx) => {
    const initial = await loadRental(tx, id);
    if (!partyOf(initial, auth)) throw new HttpError(404, 'Pesanan tidak ditemukan.');
    // Serialize with booking/archive on the resource before locking the paid order.
    await assertListingCommitment(tx, initial.assetId);
    const request = await lockPending(tx, id, requestId);
    const rental = await loadRental(tx, id);
    const now = new Date();
    if (!partyOf(rental, auth)) throw new HttpError(404, 'Pesanan tidak ditemukan.');
    if (request.proposedById === auth.userId) {
      throw new HttpError(403, 'Pengajuan harus diterima oleh pihak lain dalam pesanan.');
    }
    assertChangeable(rental, now);
    if (request.proposedStartAt <= now) {
      throw new HttpError(409, 'Waktu mulai yang diajukan sudah lewat. Ajukan jadwal lain.');
    }

    if (
      +rental.bookingStartAt !== +request.previousStartAt ||
      +rental.bookingEndAt !== +request.previousEndAt ||
      !money(rental.priceAmount).eq(request.previousPriceAmount)
    ) {
      throw new HttpError(409, 'Pesanan sudah berubah sejak pengajuan dibuat. Ajukan jadwal lagi.');
    }

    await assertBookingActors(
      tx,
      rental.buyerId,
      rental.vendorId,
      money(request.proposedPriceAmount).add(rental.depositAmount ?? 0),
      rental.currency
    );
    const reserved = await moveReservation(tx, rental, request.proposedStartAt, request.proposedEndAt);

    const difference = money(request.proposedPriceAmount).sub(request.previousPriceAmount);
    const settlement = await settleDifference(tx, rental, difference);

    // Accepted first: the database only lets the frozen schedule change to match an accepted request.
    const answered = await tx.rentalChangeRequest.update({
      where: { id: requestId },
      data: {
        status: CHANGE_STATUSES.ACCEPTED,
        respondedById: auth.userId,
        respondedAt: now,
        responseNote: payload.note || null
      }
    });
    await tx.rentalOrder.update({
      where: { id },
      data: {
        bookingStartAt: request.proposedStartAt,
        bookingEndAt: request.proposedEndAt,
        billableUnits: request.billableUnits,
        priceAmount: request.proposedPriceAmount,
        availabilityId: reserved.id
      }
    });
    const message = `Jadwal diubah atas persetujuan kedua pihak. ${settlement}`;
    await orderTimelineService.recordStatusChanged(tx, {
      targetType: PAYMENT_TARGET_TYPES.RENTAL_ORDER,
      targetId: id,
      actorId: auth.userId,
      eventType: ORDER_TIMELINE_EVENT_TYPES.STATUS_CHANGED,
      fromStatus: RENTAL_ORDER_STATUSES.CONFIRMED,
      toStatus: RENTAL_ORDER_STATUSES.CONFIRMED,
      occurredAt: now,
      title: 'Jadwal pesanan diubah',
      message,
      metadata: {
        changeRequestId: requestId,
        previousStartAt: request.previousStartAt.toISOString(),
        previousEndAt: request.previousEndAt.toISOString(),
        previousPriceAmount: request.previousPriceAmount.toString(),
        bookingStartAt: request.proposedStartAt.toISOString(),
        bookingEndAt: request.proposedEndAt.toISOString(),
        priceAmount: request.proposedPriceAmount.toString(),
        difference: difference.toString()
      }
    });
    await notificationService.createForUser(tx, {
      userId: request.proposedById,
      type: NOTIFICATION_TYPES.RENTAL_CHANGE_ANSWERED,
      title: 'Perubahan jadwal diterima',
      message,
      referenceType: PAYMENT_TARGET_TYPES.RENTAL_ORDER,
      referenceId: id
    });
    return answered;
  });
  return serializeChange(result);
}

// A higher price is taken from the Buyer's wallet, a lower one returned to it. A payment an
// Admin marked as paid outside the wallet records the difference without moving wallet money.
async function settleDifference(tx, rental, difference) {
  if (difference.eq(0)) return 'Total sewa tidak berubah.';
  const label = `${rental.currency} ${Number(difference.abs())}`;
  const payment = await tx.payment.findFirst({
    where: { rentalOrderId: rental.id, status: PAYMENT_STATUSES.SUCCEEDED }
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
      userId: rental.buyerId,
      paymentId: payment.id,
      type: difference.gt(0) ? WALLET_TRANSACTION_TYPES.PAYMENT : WALLET_TRANSACTION_TYPES.REFUND,
      status: WALLET_TRANSACTION_STATUSES.SUCCEEDED,
      amount: difference.abs(),
      currency: rental.currency,
      balanceBefore: money(wallet.balance).add(difference),
      balanceAfter: wallet.balance,
      description: difference.gt(0)
        ? 'Selisih perubahan jadwal sewa'
        : 'Pengembalian selisih perubahan jadwal sewa',
      referenceType: PAYMENT_TARGET_TYPES.RENTAL_ORDER,
      referenceId: rental.id
    }
  });
  return difference.gt(0)
    ? `Selisih ${label} dibayar dari wallet Buyer.`
    : `Selisih ${label} dikembalikan ke wallet Buyer.`;
}

async function answerWithoutChange(id, requestId, auth, payload, status) {
  const now = new Date();
  const result = await changeTransaction(async (tx) => {
    const request = await lockPending(tx, id, requestId);
    const rental = await loadRental(tx, id);
    if (!partyOf(rental, auth)) throw new HttpError(404, 'Pesanan tidak ditemukan.');
    const ownProposal = request.proposedById === auth.userId;
    if (status === CHANGE_STATUSES.REJECTED && ownProposal) {
      throw new HttpError(403, 'Tarik pengajuan Anda sendiri, bukan menolaknya.');
    }
    if (status === CHANGE_STATUSES.WITHDRAWN && !ownProposal) {
      throw new HttpError(403, 'Hanya pengaju yang dapat menarik pengajuan.');
    }
    const answered = await tx.rentalChangeRequest.update({
      where: { id: requestId },
      data: { status, respondedById: auth.userId, respondedAt: now, responseNote: payload.note || null }
    });
    if (status === CHANGE_STATUSES.REJECTED || status === CHANGE_STATUSES.WITHDRAWN) {
      await notificationService.createForUser(tx, {
        userId: ownProposal
          ? rental.buyerId === auth.userId
            ? rental.vendorId
            : rental.buyerId
          : request.proposedById,
        type: NOTIFICATION_TYPES.RENTAL_CHANGE_ANSWERED,
        title: ownProposal ? 'Pengajuan perubahan ditarik' : 'Perubahan jadwal ditolak',
        message: ownProposal
          ? 'Pengaju menarik perubahan jadwal. Pesanan tetap pada jadwal semula.'
          : 'Pengajuan perubahan jadwal ditolak. Pesanan tetap pada jadwal semula.',
        referenceType: PAYMENT_TARGET_TYPES.RENTAL_ORDER,
        referenceId: id
      });
    }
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
  const rental = await prisma.rentalOrder.findUnique({ where: { id }, include: rentalInclude });
  if (!rental || !(partyOf(rental, auth) || auth.roles?.includes('ADMIN'))) {
    throw new HttpError(404, 'Pesanan tidak ditemukan.');
  }
  const requests = await prisma.rentalChangeRequest.findMany({
    where: { rentalOrderId: id },
    orderBy: { createdAt: 'desc' },
    take: 20
  });
  return { rental: serializeRentalOrder(rental), items: requests.map(serializeChange) };
}

function serializeChange(request) {
  return {
    id: request.id,
    rentalOrderId: request.rentalOrderId,
    proposedById: request.proposedById,
    respondedById: request.respondedById,
    status: request.status,
    previousStartAt: request.previousStartAt,
    previousEndAt: request.previousEndAt,
    previousPriceAmount: Number(request.previousPriceAmount),
    proposedStartAt: request.proposedStartAt,
    proposedEndAt: request.proposedEndAt,
    proposedPriceAmount: Number(request.proposedPriceAmount),
    priceDifference: Number(money(request.proposedPriceAmount).sub(request.previousPriceAmount)),
    billableUnits: request.billableUnits,
    note: request.note,
    responseNote: request.responseNote,
    respondedAt: request.respondedAt,
    createdAt: request.createdAt
  };
}

module.exports = { accept, list, propose, reject, withdraw, CHANGE_STATUSES };
