const { Prisma } = require('@prisma/client');
const prisma = require('../../config/prisma');
const { assertTrackingSupply } = require('../tracking/tracking-policy');
const { assignForReadiness } = require('../tracking/tracking-assignment.service');
const env = require('../../config/env');
const { ASSET_STATUSES, AVAILABILITY_STATUSES } = require('../../constants/assets');
const { NOTIFICATION_TYPES } = require('../../constants/notifications');
const { ORDER_TIMELINE_EVENT_TYPES } = require('../../constants/order-timeline');
const { PAYMENT_TARGET_TYPES } = require('../../constants/payments');
const { RENTAL_ORDER_STATUSES } = require('../../constants/rentals');
const ROLES = require('../../constants/roles');
const { assertCompletionWindow } = require('../../utils/completion-window');
const HttpError = require('../../utils/http-error');
const { isAdmin } = require('../../utils/authorization');
const { assertBuyerRole } = require('../marketplace-config/marketplace-policy.service');
const { validateAddress } = require('../regions/region.service');
const notificationService = require('../notifications/notification.service');
const { refundDeposit } = require('../payments/deposit-refund.service');
const {
  buildOrderSpecificationSnapshot,
  specificationListingInclude
} = require('../orders/order-specification.service');
const {
  serializeOrderTimelineEvent,
  timelineInclude
} = require('../order-timeline/order-timeline.serializer');
const orderTimelineService = require('../order-timeline/order-timeline.service');
const { reserveAvailabilityRange } = require('../availabilities/availability-reservation.service');
const { inventoryCalendars } = require('../availabilities/inventory-capacity');
const { calculateRentalPricing } = require('./rental-pricing.service');
const {
  assertBookingActors,
  assertListingCommitment,
  publicListingWhere
} = require('../marketplace-config/booking-eligibility.service');
const configService = require('../marketplace-config/marketplace-config.service');
const { releaseAvailability } = require('../availabilities/availability-release.service');
const { rentalInclude, serializeAvailableSlot, serializeRentalOrder } = require('./rental.serializer');

const MINUTE_IN_MS = 60 * 1000;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const CANCELLABLE_RENTAL_STATUSES = [RENTAL_ORDER_STATUSES.PENDING_PAYMENT];

function createPaymentDeadline(now = new Date()) {
  if (!Number.isFinite(env.rentalPaymentExpiryMinutes) || env.rentalPaymentExpiryMinutes <= 0) {
    throw new TypeError('RENTAL_PAYMENT_EXPIRY_MINUTES must be a positive number');
  }

  return new Date(now.getTime() + env.rentalPaymentExpiryMinutes * MINUTE_IN_MS);
}

function assertCanViewRental(auth, rental) {
  if (isAdmin(auth) || rental.buyerId === auth.userId || rental.vendorId === auth.userId) {
    return;
  }

  throw new HttpError(403, 'Rental access is not allowed');
}

function assertCanManageVendorSide(auth, rental) {
  if (isAdmin(auth) || rental.vendorId === auth.userId) {
    return;
  }

  throw new HttpError(403, 'Rental management is not allowed');
}

async function getAvailabilityForRental(availabilityId, client = prisma) {
  const availability = await client.assetAvailability.findUnique({
    where: {
      id: availabilityId
    },
    include: {
      asset: {
        include: specificationListingInclude
      }
    }
  });

  if (!availability) {
    throw new HttpError(404, 'Availability not found');
  }

  return availability;
}

function assertAvailabilityCanBeRented(auth, availability, bookingStartAt, now = new Date()) {
  if (availability.asset.status !== ASSET_STATUSES.ACTIVE) {
    throw new HttpError(409, 'Listing ini sedang tidak menerima pesanan.');
  }

  if (availability.status !== AVAILABILITY_STATUSES.AVAILABLE) {
    throw new HttpError(
      409,
      'Jadwal ini baru saja dipesan atau diubah seller. Muat ulang kalender lalu pilih waktu lain.'
    );
  }

  if (!availability.priceAmount) {
    throw new HttpError(409, 'Seller belum menetapkan tarif untuk jadwal ini.');
  }

  if (bookingStartAt <= now || availability.endAt <= now) {
    throw new HttpError(409, 'Waktu mulai sudah lewat. Pilih waktu mulai yang akan datang.');
  }

  if (availability.asset.ownerId === auth.userId) {
    throw new HttpError(409, 'Buyer cannot rent their own asset');
  }
}

// Each unpaid booking holds the unit until its payment deadline, so one Buyer may hold only a
// few at a time.
const MAX_UNPAID_RENTALS_PER_BUYER = 3;

async function assertUnpaidRentalLimit(tx, buyerId, now) {
  // Parallel bookings by one Buyer take turns here, so they cannot all pass the count. Called
  // after the listing lock, keeping the asset -> user order used by the other booking paths.
  await tx.$queryRaw`SELECT "id" FROM "users" WHERE "id" = CAST(${buyerId} AS uuid) FOR UPDATE`;
  const unpaid = await tx.rentalOrder.count({
    where: {
      buyerId,
      status: RENTAL_ORDER_STATUSES.PENDING_PAYMENT,
      paymentExpiresAt: { gt: now }
    }
  });
  if (unpaid >= MAX_UNPAID_RENTALS_PER_BUYER) {
    throw new HttpError(
      409,
      `Anda masih punya ${unpaid} pesanan yang menunggu pembayaran. Bayar atau batalkan salah satunya sebelum memesan lagi.`
    );
  }
}

async function create(auth, user, payload) {
  assertBuyerRole(user);

  const initial = await getAvailabilityForRental(payload.availabilityId);
  const usageAddress = payload.usageAddress ? await validateAddress(payload.usageAddress) : null;
  const rental = await prisma.$transaction(async (tx) => {
    await assertListingCommitment(tx, initial.assetId);
    const availability = await getAvailabilityForRental(payload.availabilityId, tx);
    if (usageAddress && availability.asset.locationMode !== 'MOVING') {
      throw new HttpError(
        400,
        'Produk ini digunakan di lokasi Seller. Lokasi penggunaan lain tidak tersedia.'
      );
    }
    await assertTrackingSupply(tx, availability.asset);
    const now = new Date();
    assertAvailabilityCanBeRented(auth, availability, payload.startAt || availability.startAt, now);
    await assertUnpaidRentalLimit(tx, auth.userId, now);
    const pricing = calculateRentalPricing(availability, payload);
    const depositAmount = new Prisma.Decimal(
      availability.asset.metadata?.rentalPricing?.depositAmount ?? 0
    ).mul(pricing.quantity);
    await assertBookingActors(
      tx,
      auth.userId,
      availability.asset.ownerId,
      new Prisma.Decimal(pricing.totalPriceAmount).plus(depositAmount),
      availability.currency
    );
    const reservedAvailability = await reserveAvailabilityRange(
      tx,
      availability,
      pricing.bookingStartAt,
      pricing.bookingEndAt,
      'Unit pada jadwal ini sudah dipesan orang lain. Pilih waktu lain.',
      pricing.quantity
    );
    const paymentExpiresAt = new Date(
      Math.min(+createPaymentDeadline(now), +(reservedAvailability.occupiedStartAt || pricing.bookingStartAt))
    );
    const snapshotAvailability = {
      ...reservedAvailability,
      asset: availability.asset
    };

    return tx.rentalOrder.create({
      data: {
        buyerId: auth.userId,
        vendorId: availability.asset.ownerId,
        assetId: availability.assetId,
        availabilityId: reservedAvailability.id,
        bookingStartAt: pricing.bookingStartAt,
        bookingEndAt: pricing.bookingEndAt,
        unitPriceAmount: pricing.unitPriceAmount,
        durationUnit: pricing.durationUnit,
        billableUnits: pricing.billableUnits,
        quantity: pricing.quantity,
        priceAmount: pricing.totalPriceAmount,
        // The listing deposit per unit, frozen for this booking like its price.
        depositAmount,
        currency: availability.currency,
        notes: payload.notes || null,
        specificationSnapshot: buildOrderSpecificationSnapshot({
          listing: snapshotAvailability.asset,
          availability: snapshotAvailability,
          capturedAt: now,
          usageAddress
        }),
        paymentExpiresAt,
        timeline: {
          create: {
            targetType: PAYMENT_TARGET_TYPES.RENTAL_ORDER,
            eventType: ORDER_TIMELINE_EVENT_TYPES.CREATED,
            fromStatus: null,
            toStatus: RENTAL_ORDER_STATUSES.PENDING_PAYMENT,
            actorId: auth.userId,
            title: 'Rental order dibuat',
            message: `Rental order dibuat untuk ${availability.asset.name} dan menunggu pembayaran.`,
            metadata: {
              availabilityId: availability.id,
              assetId: availability.assetId,
              bookingStartAt: pricing.bookingStartAt.toISOString(),
              bookingEndAt: pricing.bookingEndAt.toISOString(),
              unitPriceAmount: pricing.unitPriceAmount.toString(),
              durationUnit: pricing.durationUnit,
              billableUnits: pricing.billableUnits,
              quantity: pricing.quantity,
              totalPriceAmount: pricing.totalPriceAmount.toString(),
              paymentExpiresAt: paymentExpiresAt.toISOString()
            }
          }
        }
      },
      include: rentalInclude
    });
  });

  return serializeRentalOrder(rental, auth);
}

async function listMine(auth, query) {
  const page = query.page || 1;
  const limit = query.limit || 20;
  const where = {
    OR: [
      {
        buyerId: auth.userId
      },
      {
        vendorId: auth.userId
      }
    ]
  };

  if (query.status) {
    where.status = query.status;
  }

  const [total, rentals] = await prisma.$transaction([
    prisma.rentalOrder.count({
      where
    }),
    prisma.rentalOrder.findMany({
      where,
      orderBy: {
        createdAt: 'desc'
      },
      skip: (page - 1) * limit,
      take: limit,
      include: rentalInclude
    })
  ]);

  return {
    items: rentals.map((item) => serializeRentalOrder(item, auth)),
    meta: {
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit)
    }
  };
}

async function listAvailableSlots(auth, query) {
  const page = query.page || 1;
  const limit = query.limit || 20;
  const now = new Date();
  const earliestStartAt = query.startFrom && query.startFrom > now ? query.startFrom : now;
  const assetWhere = {
    ...publicListingWhere(await configService.ensureConfig())
  };
  const where = {
    status: AVAILABILITY_STATUSES.AVAILABLE,
    endAt: {
      gt: earliestStartAt
    },
    priceAmount: {
      not: null
    },
    asset: assetWhere
  };

  if (!isAdmin(auth)) {
    assetWhere.ownerId = {
      not: auth.userId
    };
  }

  if (query.assetType) {
    assetWhere.assetType = query.assetType;
  }

  if (query.location) {
    assetWhere.OR = [
      {
        baseLocation: {
          contains: query.location,
          mode: 'insensitive'
        }
      },
      {
        serviceArea: {
          contains: query.location,
          mode: 'insensitive'
        }
      }
    ];
  }

  if (query.startTo) {
    where.startAt = { lte: query.startTo };
    if (query.startTo < earliestStartAt) where.id = { in: [] };
  }

  if (query.minPrice !== undefined) {
    where.priceAmount.gte = query.minPrice;
  }

  if (query.maxPrice !== undefined) {
    where.priceAmount.lte = query.maxPrice;
  }

  const [total, availabilities] = await prisma.$transaction([
    prisma.assetAvailability.count({
      where
    }),
    prisma.assetAvailability.findMany({
      where,
      orderBy: {
        startAt: 'asc'
      },
      skip: (page - 1) * limit,
      take: limit,
      include: {
        asset: {
          include: {
            category: true,
            owner: {
              select: {
                id: true,
                name: true,
                email: true,
                verificationStatus: true
              }
            },
            media: {
              orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }]
            }
          }
        }
      }
    })
  ]);

  const slotsByAsset = new Map();
  for (const slot of availabilities) {
    if (!slotsByAsset.has(slot.assetId)) slotsByAsset.set(slot.assetId, []);
    slotsByAsset.get(slot.assetId).push(slot);
  }
  const enriched = new Map();
  const calendarAssets = await inventoryCalendars(
    prisma,
    [...slotsByAsset.values()].map((slots) => ({ ...slots[0].asset, availabilities: slots }))
  );
  for (const asset of calendarAssets) {
    for (const slot of asset.availabilities) enriched.set(slot.id, slot);
  }
  return {
    items: availabilities.map((slot) => serializeAvailableSlot(enriched.get(slot.id))),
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
  const where = {};

  if (query.status) {
    where.status = query.status;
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
      { asset: { is: { name: containsSearch } } }
    ];

    if (UUID_PATTERN.test(query.search)) {
      searchFilters.push(
        { id: query.search },
        { buyerId: query.search },
        { vendorId: query.search },
        { assetId: query.search },
        { availabilityId: query.search }
      );
    }

    where.OR = searchFilters;
  }

  const [total, rentals] = await prisma.$transaction([
    prisma.rentalOrder.count({
      where
    }),
    prisma.rentalOrder.findMany({
      where,
      orderBy: {
        createdAt: 'desc'
      },
      skip: (page - 1) * limit,
      take: limit,
      include: rentalInclude
    })
  ]);

  return {
    items: rentals.map((item) => serializeRentalOrder(item, { roles: ['ADMIN'] })),
    meta: {
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit)
    }
  };
}

async function getById(id, auth) {
  const rental = await prisma.rentalOrder.findUnique({
    where: {
      id
    },
    include: rentalInclude
  });

  if (!rental) {
    throw new HttpError(404, 'Rental not found');
  }

  assertCanViewRental(auth, rental);

  return serializeRentalOrder(rental, auth);
}

async function listTimeline(id, auth) {
  const rental = await prisma.rentalOrder.findUnique({
    where: {
      id
    },
    include: {
      timeline: timelineInclude
    }
  });

  if (!rental) {
    throw new HttpError(404, 'Rental not found');
  }

  assertCanViewRental(auth, rental);

  return rental.timeline.map((item) => serializeOrderTimelineEvent(item, auth));
}

async function cancel(id, auth, input = {}) {
  const existingRental = await prisma.rentalOrder.findUnique({
    where: {
      id
    },
    include: rentalInclude
  });

  if (!existingRental) {
    throw new HttpError(404, 'Rental not found');
  }

  assertCanViewRental(auth, existingRental);

  if (!CANCELLABLE_RENTAL_STATUSES.includes(existingRental.status)) {
    throw new HttpError(
      409,
      'Hanya pesanan yang belum dibayar dapat dibatalkan. Pesanan berbayar tidak dapat dibatalkan melalui alur ini.'
    );
  }

  const cancellationReason = typeof input.reason === 'string' ? input.reason.trim() : '';

  if (isAdmin(auth) && cancellationReason.length < 10) {
    throw new HttpError(400, 'Cancellation reason is required for admin actions');
  }

  const cancellationMessage = `Direct rental ${existingRental.id} dibatalkan sebelum pembayaran.${
    cancellationReason ? ` Alasan pembatalan: ${cancellationReason}` : ''
  }`;

  const cancelledAt = new Date();
  const rental = await prisma.$transaction(async (tx) => {
    const statusUpdate = await tx.rentalOrder.updateMany({
      where: {
        id,
        status: existingRental.status
      },
      data: {
        status: RENTAL_ORDER_STATUSES.CANCELLED,
        cancelledAt
      }
    });

    if (statusUpdate.count !== 1) {
      throw new HttpError(
        409,
        'Hanya pesanan yang belum dibayar dapat dibatalkan. Pesanan berbayar tidak dapat dibatalkan melalui alur ini.'
      );
    }

    const availabilityRelease = await releaseAvailability(tx, existingRental.availabilityId);

    if (availabilityRelease.count !== 1) {
      throw new HttpError(409, 'Rental availability could not be released');
    }

    const cancelledRental = await tx.rentalOrder.findUnique({
      where: {
        id
      },
      include: rentalInclude
    });

    if (!cancelledRental) {
      throw new HttpError(409, 'Rental is no longer available');
    }

    await orderTimelineService.recordStatusChanged(tx, {
      targetType: PAYMENT_TARGET_TYPES.RENTAL_ORDER,
      targetId: cancelledRental.id,
      actorId: auth.userId,
      eventType: ORDER_TIMELINE_EVENT_TYPES.CANCELLED,
      fromStatus: existingRental.status,
      toStatus: RENTAL_ORDER_STATUSES.CANCELLED,
      occurredAt: cancelledAt,
      title: 'Direct rental dibatalkan',
      message: cancellationMessage,
      metadata: {
        reason: isAdmin(auth) ? 'ADMIN_CANCEL' : 'MANUAL_CANCEL',
        cancellationReason: cancellationReason || null,
        availabilityReleased: availabilityRelease.count === 1
      }
    });

    await notificationService.createManyForUsers(tx, [
      {
        userId: cancelledRental.buyerId,
        type: NOTIFICATION_TYPES.RENTAL_CANCELLED,
        title: 'Direct rental dibatalkan',
        message: cancellationMessage,
        referenceType: 'RENTAL_ORDER',
        referenceId: cancelledRental.id
      },
      {
        userId: cancelledRental.vendorId,
        type: NOTIFICATION_TYPES.RENTAL_CANCELLED,
        title: 'Direct rental dibatalkan',
        message: cancellationMessage,
        referenceType: 'RENTAL_ORDER',
        referenceId: cancelledRental.id
      }
    ]);

    return cancelledRental;
  });

  return serializeRentalOrder(rental, auth);
}

async function complete(id, auth, input = {}) {
  const existingRental = await prisma.rentalOrder.findUnique({
    where: {
      id
    },
    include: rentalInclude
  });

  if (!existingRental) {
    throw new HttpError(404, 'Rental not found');
  }

  assertCanManageVendorSide(auth, existingRental);

  if (existingRental.status !== RENTAL_ORDER_STATUSES.CONFIRMED) {
    throw new HttpError(409, 'Only confirmed rentals can be completed');
  }

  const completionNote = typeof input.completionNote === 'string' ? input.completionNote.trim() : '';

  if (completionNote.length < 10 || completionNote.length > 1000) {
    throw new HttpError(400, 'Completion note must be between 10 and 1000 characters');
  }

  const completionMessage = `Direct rental ${existingRental.id} sudah ditandai selesai. Catatan pemenuhan: ${completionNote}`;

  const rental = await prisma.$transaction(async (tx) => {
    if (typeof tx.$queryRaw === 'function') {
      await tx.$queryRaw`SELECT id FROM rental_orders WHERE id = CAST(${id} AS uuid) FOR UPDATE`;
    }
    const current = await tx.rentalOrder.findUnique({
      where: {
        id
      },
      include: rentalInclude
    });
    if (!current) {
      throw new HttpError(404, 'Rental not found');
    }
    assertCanManageVendorSide(auth, current);
    if (current.status !== RENTAL_ORDER_STATUSES.CONFIRMED) {
      throw new HttpError(409, 'Only confirmed rentals can be completed');
    }
    const completedAt = new Date();
    assertCompletionWindow({
      allowEarlyCompletion: isAdmin(auth),
      scheduledStartAt: current.bookingStartAt,
      scheduledEndAt: current.bookingEndAt,
      now: completedAt,
      subject: 'Rental order'
    });

    const statusUpdate = await tx.rentalOrder.updateMany({
      where: {
        id,
        status: RENTAL_ORDER_STATUSES.CONFIRMED
      },
      data: {
        status: RENTAL_ORDER_STATUSES.COMPLETED,
        completedAt
      }
    });

    if (statusUpdate.count !== 1) {
      throw new HttpError(409, 'Only confirmed rentals can be completed');
    }

    const completedRental = await tx.rentalOrder.findUnique({
      where: {
        id
      },
      include: rentalInclude
    });

    if (!completedRental) {
      throw new HttpError(409, 'Rental is no longer available');
    }

    const depositNote = await refundDeposit(
      tx,
      PAYMENT_TARGET_TYPES.RENTAL_ORDER,
      completedRental,
      completedAt
    );

    await orderTimelineService.recordStatusChanged(tx, {
      targetType: PAYMENT_TARGET_TYPES.RENTAL_ORDER,
      targetId: completedRental.id,
      actorId: auth.userId,
      eventType: ORDER_TIMELINE_EVENT_TYPES.COMPLETED,
      fromStatus: RENTAL_ORDER_STATUSES.CONFIRMED,
      toStatus: RENTAL_ORDER_STATUSES.COMPLETED,
      occurredAt: completedAt,
      title: 'Direct rental selesai',
      message: depositNote ? `${completionMessage} ${depositNote}` : completionMessage,
      metadata: {
        reason: isAdmin(auth) ? 'ADMIN_COMPLETION' : 'SELLER_COMPLETION',
        completionNote,
        ...(depositNote ? { depositRefundedAmount: completedRental.depositAmount.toString() } : {})
      }
    });

    await notificationService.createManyForUsers(tx, [
      {
        userId: completedRental.buyerId,
        type: NOTIFICATION_TYPES.RENTAL_COMPLETED,
        title: 'Direct rental selesai',
        message: depositNote ? `${completionMessage} ${depositNote}` : completionMessage,
        referenceType: 'RENTAL_ORDER',
        referenceId: completedRental.id
      },
      {
        userId: completedRental.vendorId,
        type: NOTIFICATION_TYPES.RENTAL_COMPLETED,
        title: 'Direct rental selesai',
        message: completionMessage,
        referenceType: 'RENTAL_ORDER',
        referenceId: completedRental.id
      }
    ]);

    return depositNote
      ? tx.rentalOrder.findUnique({ where: { id }, include: rentalInclude })
      : completedRental;
  });

  return serializeRentalOrder(rental, auth);
}

// Readiness is operational acknowledgement, not a second payment or reservation approval.
async function acknowledge(id, auth, input = {}) {
  const note = typeof input.note === 'string' ? input.note.trim() : '';
  if (note.length > 500) throw new HttpError(400, 'Readiness note must not exceed 500 characters');

  const rental = await prisma.$transaction(async (tx) => {
    const existing = await tx.rentalOrder.findUnique({ where: { id }, include: rentalInclude });
    if (!existing) throw new HttpError(404, 'Rental not found');
    if (existing.vendorId !== auth.userId || !auth.roles.includes(ROLES.VENDOR)) {
      throw new HttpError(403, 'Only the assigned seller can confirm readiness');
    }
    if (existing.status !== RENTAL_ORDER_STATUSES.CONFIRMED) {
      throw new HttpError(409, 'Only paid and confirmed rentals can be acknowledged');
    }
    await assignForReadiness(
      tx,
      auth,
      { targetType: 'RENTAL_ORDER', targetId: id },
      input.trackingUnitIds,
      existing
    );
    if (existing.sellerAcknowledgedAt) return existing;

    const acknowledgedAt = new Date();
    const updated = await tx.rentalOrder.updateMany({
      where: {
        id,
        vendorId: auth.userId,
        status: RENTAL_ORDER_STATUSES.CONFIRMED,
        sellerAcknowledgedAt: null
      },
      data: { sellerAcknowledgedAt: acknowledgedAt, sellerAcknowledgementNote: note || null }
    });
    if (updated.count === 1) {
      await orderTimelineService.createEvent(tx, {
        targetType: PAYMENT_TARGET_TYPES.RENTAL_ORDER,
        targetId: id,
        actorId: auth.userId,
        eventType: ORDER_TIMELINE_EVENT_TYPES.STATUS_CHANGED,
        title: 'Seller mengonfirmasi kesiapan',
        message: note || 'Seller siap memenuhi pesanan sesuai jadwal dan lokasi yang disepakati.',
        occurredAt: acknowledgedAt,
        metadata: { reason: 'SELLER_ACKNOWLEDGED' }
      });
      await notificationService.createManyForUsers(
        tx,
        [existing.buyerId, existing.vendorId].map((userId) => ({
          userId,
          type: NOTIFICATION_TYPES.RENTAL_ACKNOWLEDGED,
          title: 'Seller siap memenuhi pesanan',
          message: `Kesiapan pesanan ${existing.asset?.name || id} telah dikonfirmasi oleh Seller.`,
          referenceType: 'RENTAL_ORDER',
          referenceId: id
        }))
      );
    }
    const current = await tx.rentalOrder.findUnique({ where: { id }, include: rentalInclude });
    if (!current || current.status !== RENTAL_ORDER_STATUSES.CONFIRMED) {
      throw new HttpError(409, 'Rental status has changed; reload the order');
    }
    return current;
  });
  return serializeRentalOrder(rental, auth);
}

module.exports = {
  acknowledge,
  cancel,
  complete,
  create,
  getById,
  listAvailableSlots,
  listTimeline,
  list,
  listMine
};
