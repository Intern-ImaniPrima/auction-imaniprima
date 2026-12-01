const prisma = require('../../config/prisma');
const { assertTrackingSupply } = require('../tracking/tracking-policy');
const { hasBuffer } = require('../availabilities/booking-buffer');
const { quantityOf, assertRequestedQuantity, rethrowCapacityError } = require('../../utils/rental-quantity');
const { assertRequestCategory } = require('../service-requests/service-request-category.service');
const {
  assertBookingActors,
  assertListingCommitment
} = require('../marketplace-config/booking-eligibility.service');
const env = require('../../config/env');
const { ASSET_STATUSES, AVAILABILITY_STATUSES } = require('../../constants/assets');
const {
  ACTIVE_AUCTION_STATUSES,
  AUCTION_STATUSES,
  AUCTION_TYPES,
  PUBLIC_AUCTION_STATUSES
} = require('../../constants/auctions');
const { BID_STATUSES } = require('../../constants/bids');
const { DURATION_UNITS } = require('../../constants/duration-units');
const { NOTIFICATION_TYPES } = require('../../constants/notifications');
const { ORDER_STATUSES, ORDER_TYPES } = require('../../constants/orders');
const { ORDER_TIMELINE_EVENT_TYPES } = require('../../constants/order-timeline');
const { PAYMENT_TARGET_TYPES } = require('../../constants/payments');
const { SERVICE_REQUEST_STATUSES } = require('../../constants/service-requests');
const HttpError = require('../../utils/http-error');
const { withAuctionLock } = require('../../utils/transaction-lock');
const { assertCanManageAsset } = require('../assets/asset.service');
const { isAdmin } = require('../../utils/authorization');
const {
  buildRequestedAttributeFilterConditions,
  applyServiceRequestFilters
} = require('./auction-attribute-filter.service');
const { reserveReverseOfferRange } = require('../availabilities/availability-reservation.service');
const { offerPeriods, normalizePeriods } = require('../../utils/quantity-periods');
const {
  assertBuyerEligible,
  assertBuyerRole,
  assertSellerEligible,
  resolveMarketplaceCurrency
} = require('../marketplace-config/marketplace-policy.service');
const notificationService = require('../notifications/notification.service');
const { buildOrderSpecificationSnapshot } = require('../orders/order-specification.service');
const { offerDeposit } = require('../bids/reverse-offer');
const { auctionInclude, serializeAuction } = require('./auction.serializer');

const MINUTE_IN_MS = 60 * 1000;

function createAuctionOrderPaymentDeadline(now = new Date()) {
  if (!Number.isFinite(env.auctionOrderPaymentExpiryMinutes) || env.auctionOrderPaymentExpiryMinutes <= 0) {
    throw new TypeError('AUCTION_ORDER_PAYMENT_EXPIRY_MINUTES must be a positive number');
  }

  return new Date(now.getTime() + env.auctionOrderPaymentExpiryMinutes * MINUTE_IN_MS);
}

function buildAuctionData(payload) {
  const data = {};

  if (payload.title !== undefined) data.title = payload.title;
  if (payload.description !== undefined) data.description = payload.description || null;
  if (payload.auctionType !== undefined) data.auctionType = payload.auctionType;
  if (payload.startAt !== undefined) data.startAt = payload.startAt;
  if (payload.endAt !== undefined) data.endAt = payload.endAt;
  if (payload.startingPrice !== undefined) data.startingPrice = payload.startingPrice;
  if (payload.reservePrice !== undefined) data.reservePrice = payload.reservePrice;
  if (payload.bidStepAmount !== undefined) data.bidStepAmount = payload.bidStepAmount;
  if (payload.currency !== undefined) data.currency = payload.currency;

  return data;
}

function resolvePublishedStatus(startAt, endAt, now = new Date()) {
  if (endAt <= now) {
    throw new HttpError(409, 'Auction window has already ended');
  }

  if (startAt <= now && endAt > now) {
    return AUCTION_STATUSES.OPEN;
  }

  return AUCTION_STATUSES.SCHEDULED;
}

function assertCanManageAuction(auth, auction) {
  if (isAdmin(auth) || auction.creatorId === auth.userId) {
    return;
  }

  throw new HttpError(403, 'Auction management is not allowed');
}

function resolveOrderType(auction) {
  return auction.auctionType === AUCTION_TYPES.FORWARD
    ? ORDER_TYPES.FORWARD_AUCTION
    : ORDER_TYPES.REVERSE_AUCTION;
}

function buildOrderData(
  auction,
  winningBid,
  availabilityId = auction.availabilityId || null,
  paymentExpiresAt = createAuctionOrderPaymentDeadline()
) {
  const isForwardAuction = auction.auctionType === AUCTION_TYPES.FORWARD;
  const bookingSchedule = isForwardAuction
    ? auction.availability
    : winningBid.offeredStartAt && winningBid.offeredEndAt
      ? { startAt: winningBid.offeredStartAt, endAt: winningBid.offeredEndAt }
      : auction.serviceRequest;

  if (!bookingSchedule) {
    throw new HttpError(409, 'Auction order schedule is unavailable');
  }

  return {
    orderType: resolveOrderType(auction),
    auctionId: auction.id,
    winningBidId: winningBid.id,
    buyerId: isForwardAuction ? winningBid.bidderId : auction.creatorId,
    vendorId: isForwardAuction ? auction.creatorId : winningBid.bidderId,
    assetId: isForwardAuction ? auction.assetId || null : winningBid.assetId || null,
    availabilityId,
    serviceRequestId: auction.serviceRequestId || null,
    bookingStartAt: bookingSchedule.startAt,
    bookingEndAt: bookingSchedule.endAt,
    unitPriceAmount: winningBid.amount,
    durationUnit: DURATION_UNITS.AUCTION,
    billableUnits: 1,
    quantity: quantityOf(winningBid.quantity),
    amount: winningBid.amount,
    depositAmount: isForwardAuction ? 0 : offerDeposit(winningBid, quantityOf(winningBid.quantity)),
    currency: winningBid.currency,
    paymentExpiresAt
  };
}

function assertAuctionInsideWindow(payload, sourceStartAt, sourceEndAt, message) {
  if (payload.startAt < sourceStartAt || payload.endAt > sourceEndAt) {
    throw new HttpError(400, message);
  }
}

function assertReverseAuctionBeforeService(payload, serviceStartAt) {
  if (payload.endAt > serviceStartAt) {
    throw new HttpError(400, 'Reverse auction must end on or before the service request starts');
  }
}

function assertAuctionCurrencyMatchesSource(currency, sourceCurrency, sourceLabel) {
  if (currency !== sourceCurrency) {
    throw new HttpError(400, `Auction currency must match ${sourceLabel} currency`);
  }
}

async function getWinningBidForAuction(auction, client = prisma) {
  return client.bid.findFirst({
    where: {
      auctionId: auction.id,
      status: BID_STATUSES.ACTIVE
    },
    include: {
      asset: auctionInclude.asset
    },
    orderBy: {
      amount: auction.auctionType === AUCTION_TYPES.FORWARD ? 'desc' : 'asc'
    }
  });
}

function assertAuctionMatchesSourceSchedule(auctionType, payload, source) {
  if (auctionType === AUCTION_TYPES.FORWARD) {
    assertAuctionInsideWindow(
      payload,
      source.startAt,
      source.endAt,
      'Auction schedule must be inside the selected availability window'
    );
    return;
  }

  assertReverseAuctionBeforeService(payload, source.startAt);
}

async function getAvailabilityForAuction(availabilityId) {
  const availability = await prisma.assetAvailability.findUnique({
    where: {
      id: availabilityId
    },
    include: {
      asset: true
    }
  });

  if (!availability) {
    throw new HttpError(404, 'Availability not found');
  }

  return availability;
}

async function getServiceRequestForAuction(serviceRequestId) {
  const serviceRequest = await prisma.serviceRequest.findUnique({
    where: {
      id: serviceRequestId
    }
  });

  if (!serviceRequest) {
    throw new HttpError(404, 'Service request not found');
  }

  return serviceRequest;
}

async function assertNoActiveAuctionForAvailability(availabilityId, excludeAuctionId = null) {
  const existingAuction = await prisma.auction.findFirst({
    where: {
      availabilityId,
      id: excludeAuctionId
        ? {
            not: excludeAuctionId
          }
        : undefined,
      status: {
        in: ACTIVE_AUCTION_STATUSES
      }
    }
  });

  if (existingAuction) {
    throw new HttpError(409, 'An active auction already exists for this availability');
  }
}

async function assertNoActiveAuctionForServiceRequest(serviceRequestId, excludeAuctionId = null) {
  const existingAuction = await prisma.auction.findFirst({
    where: {
      serviceRequestId,
      id: excludeAuctionId
        ? {
            not: excludeAuctionId
          }
        : undefined,
      status: {
        in: ACTIVE_AUCTION_STATUSES
      }
    }
  });

  if (existingAuction) {
    throw new HttpError(409, 'An active auction already exists for this service request');
  }
}

async function createForwardAuction(auth, user, payload) {
  const marketplaceConfig = await assertSellerEligible(user);
  const currency = await resolveMarketplaceCurrency(payload.currency, marketplaceConfig);

  const availability = await getAvailabilityForAuction(payload.availabilityId);
  assertCanManageAsset(auth, availability.asset);

  if (availability.asset.status !== ASSET_STATUSES.ACTIVE) {
    throw new HttpError(409, 'Asset must be active before creating an auction');
  }

  if (availability.status !== AVAILABILITY_STATUSES.AVAILABLE) {
    throw new HttpError(409, 'Availability must be available before creating an auction');
  }

  if (
    quantityOf(availability.asset.totalQuantity) > 1 ||
    availability.asset.inventoryPoolId ||
    hasBuffer(availability.asset)
  ) {
    throw new HttpError(409, 'Lelang forward hanya didukung untuk listing 1 unit tanpa pool atau buffer.');
  }

  assertAuctionCurrencyMatchesSource(currency, availability.currency, 'availability');

  assertAuctionInsideWindow(
    payload,
    availability.startAt,
    availability.endAt,
    'Auction schedule must be inside the selected availability window'
  );
  await assertNoActiveAuctionForAvailability(payload.availabilityId);

  const auction = await prisma.auction.create({
    data: {
      creatorId: auth.userId,
      assetId: availability.assetId,
      availabilityId: availability.id,
      serviceRequestId: null,
      ...buildAuctionData({
        ...payload,
        currency
      })
    },
    include: auctionInclude
  });

  return serializeAuction(auction, auth);
}

async function createReverseAuction(auth, user, payload) {
  assertBuyerRole(user);

  const serviceRequest = await getServiceRequestForAuction(payload.serviceRequestId);

  if (!isAdmin(auth) && serviceRequest.buyerId !== auth.userId) {
    throw new HttpError(403, 'Service request management is not allowed');
  }

  if (serviceRequest.status !== SERVICE_REQUEST_STATUSES.OPEN) {
    throw new HttpError(409, 'Service request must be open before creating a reverse auction');
  }

  if (
    serviceRequest.maxBudget !== null &&
    serviceRequest.maxBudget !== undefined &&
    Number(payload.startingPrice) > Number(serviceRequest.maxBudget)
  ) {
    throw new HttpError(400, 'Harga batas atas lelang tidak boleh melebihi anggaran maksimal kebutuhan.');
  }

  const marketplaceConfig = await assertBuyerEligible(
    user,
    payload.startingPrice,
    payload.currency || serviceRequest.currency
  );
  const currency = await resolveMarketplaceCurrency(payload.currency, marketplaceConfig);
  assertAuctionCurrencyMatchesSource(currency, serviceRequest.currency, 'service request');

  assertReverseAuctionBeforeService(payload, serviceRequest.startAt);
  await assertNoActiveAuctionForServiceRequest(payload.serviceRequestId);

  const auction = await prisma.auction.create({
    data: {
      creatorId: auth.userId,
      assetId: null,
      availabilityId: null,
      serviceRequestId: serviceRequest.id,
      ...buildAuctionData({
        ...payload,
        currency
      })
    },
    include: auctionInclude
  });

  return serializeAuction(auction, auth);
}

async function create(auth, user, payload) {
  if (payload.auctionType === AUCTION_TYPES.FORWARD) {
    return createForwardAuction(auth, user, payload);
  }

  if (payload.auctionType === AUCTION_TYPES.REVERSE) {
    return createReverseAuction(auth, user, payload);
  }

  throw new HttpError(400, 'Unsupported auction type');
}

async function list(query, auth) {
  const page = query.page || 1;
  const limit = query.limit || 20;
  const where = {};
  const requestedAttributeFilterConditions = await buildRequestedAttributeFilterConditions(query);

  if (query.auctionType) {
    where.auctionType = query.auctionType;
  }

  if (isAdmin(auth)) {
    if (query.status) {
      where.status = query.status;
    }
  } else {
    where.status =
      query.status && PUBLIC_AUCTION_STATUSES.includes(query.status)
        ? query.status
        : { in: PUBLIC_AUCTION_STATUSES };
  }

  applyServiceRequestFilters(where, query, requestedAttributeFilterConditions);

  const [total, auctions] = await prisma.$transaction([
    prisma.auction.count({
      where
    }),
    prisma.auction.findMany({
      where,
      orderBy: {
        startAt: 'asc'
      },
      skip: (page - 1) * limit,
      take: limit,
      include: auctionInclude
    })
  ]);

  return {
    items: auctions.map((auction) => serializeAuction(auction, auth)),
    meta: {
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit)
    }
  };
}

async function listMine(userId, query) {
  const page = query.page || 1;
  const limit = query.limit || 20;
  const requestedAttributeFilterConditions = await buildRequestedAttributeFilterConditions(query);
  const where = {
    creatorId: userId
  };

  if (query.status) {
    where.status = query.status;
  }

  if (query.auctionType) {
    where.auctionType = query.auctionType;
  }

  applyServiceRequestFilters(where, query, requestedAttributeFilterConditions);

  const [total, auctions] = await prisma.$transaction([
    prisma.auction.count({
      where
    }),
    prisma.auction.findMany({
      where,
      orderBy: {
        createdAt: 'desc'
      },
      skip: (page - 1) * limit,
      take: limit,
      include: auctionInclude
    })
  ]);

  return {
    items: auctions.map((auction) => serializeAuction(auction, { userId, roles: [] })),
    meta: {
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit)
    }
  };
}

async function getById(id, auth) {
  const auction = await prisma.auction.findUnique({
    where: {
      id
    },
    include: auctionInclude
  });

  if (!auction) {
    throw new HttpError(404, 'Auction not found');
  }

  const canViewPrivate = isAdmin(auth) || auction.creatorId === auth.userId;

  if (!PUBLIC_AUCTION_STATUSES.includes(auction.status) && !canViewPrivate) {
    throw new HttpError(403, 'Auction access is not allowed');
  }

  return serializeAuction(auction, auth);
}

async function update(id, auth, user, payload) {
  const existingAuction = await prisma.auction.findUnique({
    where: {
      id
    },
    include: auctionInclude
  });

  if (!existingAuction) {
    throw new HttpError(404, 'Auction not found');
  }

  assertCanManageAuction(auth, existingAuction);

  let marketplaceConfig = null;

  if (!isAdmin(auth) && existingAuction.auctionType === AUCTION_TYPES.FORWARD) {
    marketplaceConfig = await assertSellerEligible(user);
  }

  if (!isAdmin(auth) && existingAuction.auctionType === AUCTION_TYPES.REVERSE) {
    assertBuyerRole(user);
  }

  if (existingAuction.status !== AUCTION_STATUSES.DRAFT) {
    throw new HttpError(409, 'Only draft auctions can be updated');
  }

  const nextStartAt = payload.startAt || existingAuction.startAt;
  const nextEndAt = payload.endAt || existingAuction.endAt;
  const nextStartingPrice = payload.startingPrice || existingAuction.startingPrice;
  const nextCurrency = payload.currency || existingAuction.currency;

  if (!isAdmin(auth) && existingAuction.auctionType === AUCTION_TYPES.REVERSE) {
    marketplaceConfig = await assertBuyerEligible(user, nextStartingPrice, nextCurrency);
  }

  if (
    existingAuction.auctionType === AUCTION_TYPES.REVERSE &&
    existingAuction.serviceRequest?.maxBudget !== null &&
    existingAuction.serviceRequest?.maxBudget !== undefined &&
    Number(nextStartingPrice) > Number(existingAuction.serviceRequest.maxBudget)
  ) {
    throw new HttpError(400, 'Harga batas atas lelang tidak boleh melebihi anggaran maksimal kebutuhan.');
  }

  const currency = await resolveMarketplaceCurrency(nextCurrency, marketplaceConfig);
  const currencySource =
    existingAuction.auctionType === AUCTION_TYPES.FORWARD
      ? {
          currency: existingAuction.availability.currency,
          label: 'availability'
        }
      : {
          currency: existingAuction.serviceRequest.currency,
          label: 'service request'
        };
  assertAuctionCurrencyMatchesSource(currency, currencySource.currency, currencySource.label);

  if (nextEndAt <= nextStartAt) {
    throw new HttpError(400, 'End time must be after start time');
  }

  const auctionSource =
    existingAuction.auctionType === AUCTION_TYPES.FORWARD
      ? existingAuction.availability
      : existingAuction.serviceRequest;
  assertAuctionMatchesSourceSchedule(
    existingAuction.auctionType,
    {
      startAt: nextStartAt,
      endAt: nextEndAt
    },
    auctionSource
  );

  const auction = await prisma.auction.update({
    where: {
      id
    },
    data: buildAuctionData({
      ...payload,
      currency
    }),
    include: auctionInclude
  });

  return serializeAuction(auction, auth);
}

async function publish(id, auth, user) {
  const auctionPreview = await prisma.auction.findUnique({
    where: {
      id
    },
    include: auctionInclude
  });

  if (!auctionPreview) {
    throw new HttpError(404, 'Auction not found');
  }

  assertCanManageAuction(auth, auctionPreview);

  let marketplaceConfig = null;

  if (!isAdmin(auth) && auctionPreview.auctionType === AUCTION_TYPES.FORWARD) {
    marketplaceConfig = await assertSellerEligible(user);
  }

  if (!isAdmin(auth) && auctionPreview.auctionType === AUCTION_TYPES.REVERSE) {
    marketplaceConfig = await assertBuyerEligible(
      user,
      auctionPreview.startingPrice,
      auctionPreview.currency
    );
  }

  if (auctionPreview.status !== AUCTION_STATUSES.DRAFT) {
    throw new HttpError(409, 'Only draft auctions can be published');
  }

  const currency = await resolveMarketplaceCurrency(auctionPreview.currency, marketplaceConfig);

  const auction = await withAuctionLock(prisma, id, async (tx) => {
    const existingAuction = await tx.auction.findUnique({
      where: {
        id
      },
      include: auctionInclude
    });

    if (!existingAuction) {
      throw new HttpError(404, 'Auction not found');
    }

    assertCanManageAuction(auth, existingAuction);

    if (existingAuction.status !== AUCTION_STATUSES.DRAFT) {
      throw new HttpError(409, 'Only draft auctions can be published');
    }

    if (existingAuction.updatedAt.getTime() !== auctionPreview.updatedAt.getTime()) {
      throw new HttpError(409, 'Auction changed while publishing. Please retry');
    }

    assertAuctionCurrencyMatchesSource(currency, existingAuction.currency, 'auction');

    const currencySource =
      existingAuction.auctionType === AUCTION_TYPES.FORWARD
        ? {
            currency: existingAuction.availability.currency,
            label: 'availability'
          }
        : {
            currency: existingAuction.serviceRequest.currency,
            label: 'service request'
          };
    assertAuctionCurrencyMatchesSource(currency, currencySource.currency, currencySource.label);

    const auctionSource =
      existingAuction.auctionType === AUCTION_TYPES.FORWARD
        ? existingAuction.availability
        : existingAuction.serviceRequest;
    assertAuctionMatchesSourceSchedule(existingAuction.auctionType, existingAuction, auctionSource);

    const nextStatus = resolvePublishedStatus(existingAuction.startAt, existingAuction.endAt);

    if (existingAuction.auctionType === AUCTION_TYPES.FORWARD) {
      if (existingAuction.asset.status !== ASSET_STATUSES.ACTIVE) {
        throw new HttpError(409, 'Asset must be active before publishing an auction');
      }

      if (existingAuction.availability.status !== AVAILABILITY_STATUSES.AVAILABLE) {
        throw new HttpError(409, 'Availability must be available before publishing an auction');
      }

      if (
        quantityOf(existingAuction.asset.totalQuantity) > 1 ||
        existingAuction.asset.inventoryPoolId ||
        hasBuffer(existingAuction.asset)
      ) {
        throw new HttpError(
          409,
          'Lelang forward hanya didukung untuk listing 1 unit tanpa pool atau buffer.'
        );
      }

      if (typeof tx.assetAvailability?.findFirst === 'function') {
        const overlappingReserved = await tx.assetAvailability.findFirst({
          where: {
            assetId: existingAuction.assetId,
            status: AVAILABILITY_STATUSES.RESERVED,
            startAt: { lt: existingAuction.availability.endAt },
            endAt: { gt: existingAuction.availability.startAt }
          },
          select: { id: true }
        });
        if (overlappingReserved) {
          throw new HttpError(409, 'Availability must be available before publishing an auction');
        }
      }

      let reservedAvailability;
      try {
        reservedAvailability = await tx.assetAvailability.updateMany({
          where: {
            id: existingAuction.availabilityId,
            status: AVAILABILITY_STATUSES.AVAILABLE,
            updatedAt: existingAuction.availability.updatedAt
          },
          data: {
            status: AVAILABILITY_STATUSES.RESERVED
          }
        });
      } catch (error) {
        rethrowCapacityError(error);
      }

      if (reservedAvailability.count !== 1) {
        throw new HttpError(409, 'Availability must be available before publishing an auction');
      }
    } else {
      if (existingAuction.serviceRequest.status !== SERVICE_REQUEST_STATUSES.OPEN) {
        throw new HttpError(409, 'Service request must be open before publishing a reverse auction');
      }

      if (
        existingAuction.serviceRequest.maxBudget !== null &&
        existingAuction.serviceRequest.maxBudget !== undefined &&
        Number(existingAuction.startingPrice) > Number(existingAuction.serviceRequest.maxBudget)
      ) {
        throw new HttpError(400, 'Harga batas atas lelang tidak boleh melebihi anggaran maksimal kebutuhan.');
      }

      await assertRequestCategory(tx, existingAuction.serviceRequest.categoryId);
      const reservedServiceRequest = await tx.serviceRequest.updateMany({
        where: {
          id: existingAuction.serviceRequestId,
          status: SERVICE_REQUEST_STATUSES.OPEN,
          updatedAt: existingAuction.serviceRequest.updatedAt
        },
        data: {
          status: SERVICE_REQUEST_STATUSES.ON_AUCTION
        }
      });

      if (reservedServiceRequest.count !== 1) {
        throw new HttpError(409, 'Service request must be open before publishing a reverse auction');
      }
    }

    return tx.auction.update({
      where: {
        id
      },
      data: {
        status: nextStatus,
        publishedAt: new Date()
      },
      include: auctionInclude
    });
  });

  return serializeAuction(auction, auth);
}

async function cancel(id, auth) {
  const auction = await withAuctionLock(prisma, id, async (tx) => {
    const existingAuction = await tx.auction.findUnique({
      where: {
        id
      },
      include: auctionInclude
    });

    if (!existingAuction) {
      throw new HttpError(404, 'Auction not found');
    }

    assertCanManageAuction(auth, existingAuction);

    if ([AUCTION_STATUSES.CANCELLED, AUCTION_STATUSES.CLOSED].includes(existingAuction.status)) {
      throw new HttpError(409, 'Auction cannot be cancelled from its current status');
    }

    const shouldReleaseSource = [AUCTION_STATUSES.SCHEDULED, AUCTION_STATUSES.OPEN].includes(
      existingAuction.status
    );

    if (shouldReleaseSource && existingAuction.auctionType === AUCTION_TYPES.FORWARD) {
      await tx.assetAvailability.updateMany({
        where: {
          id: existingAuction.availabilityId,
          status: AVAILABILITY_STATUSES.RESERVED
        },
        data: {
          status: AVAILABILITY_STATUSES.AVAILABLE
        }
      });
    }

    if (shouldReleaseSource && existingAuction.auctionType === AUCTION_TYPES.REVERSE) {
      await tx.serviceRequest.updateMany({
        where: {
          id: existingAuction.serviceRequestId,
          status: SERVICE_REQUEST_STATUSES.ON_AUCTION
        },
        data: {
          status: SERVICE_REQUEST_STATUSES.OPEN
        }
      });
    }

    await tx.bid.updateMany({
      where: {
        auctionId: existingAuction.id,
        status: BID_STATUSES.ACTIVE
      },
      data: {
        status: BID_STATUSES.REJECTED
      }
    });

    return tx.auction.update({
      where: {
        id
      },
      data: {
        status: AUCTION_STATUSES.CANCELLED,
        cancelledAt: new Date()
      },
      include: auctionInclude
    });
  });

  return serializeAuction(auction, auth);
}

async function close(id, auth) {
  const auction = await withAuctionLock(prisma, id, async (tx) => {
    const existingAuction = await tx.auction.findUnique({
      where: {
        id
      },
      include: auctionInclude
    });

    if (!existingAuction) {
      throw new HttpError(404, 'Auction not found');
    }

    assertCanManageAuction(auth, existingAuction);

    if (![AUCTION_STATUSES.SCHEDULED, AUCTION_STATUSES.OPEN].includes(existingAuction.status)) {
      throw new HttpError(409, 'Auction cannot be closed from its current status');
    }

    const now = new Date();

    if (!isAdmin(auth) && existingAuction.endAt > now) {
      throw new HttpError(409, 'Auction cannot be closed before end time');
    }

    const winningBid = await getWinningBidForAuction(existingAuction, tx);

    if (existingAuction.auctionType === AUCTION_TYPES.REVERSE && winningBid) {
      throw new HttpError(409, 'Reverse auction winner must be selected explicitly');
    }

    const reserveMet =
      existingAuction.auctionType !== AUCTION_TYPES.FORWARD ||
      !winningBid ||
      existingAuction.reservePrice === null ||
      existingAuction.reservePrice === undefined ||
      Number(winningBid.amount) >= Number(existingAuction.reservePrice);

    const effectiveWinningBid = reserveMet ? winningBid : null;

    if (
      effectiveWinningBid &&
      existingAuction.auctionType === AUCTION_TYPES.FORWARD &&
      existingAuction.asset?.status === ASSET_STATUSES.ARCHIVED
    ) {
      throw new HttpError(409, 'Listing sudah diarsipkan dan tidak dapat dipesan.');
    }

    if (existingAuction.auctionType === AUCTION_TYPES.REVERSE) {
      const closedServiceRequest = await tx.serviceRequest.updateMany({
        where: {
          id: existingAuction.serviceRequestId,
          status: SERVICE_REQUEST_STATUSES.ON_AUCTION
        },
        data: {
          status: SERVICE_REQUEST_STATUSES.CLOSED,
          closedAt: now
        }
      });

      if (closedServiceRequest.count !== 1) {
        throw new HttpError(409, 'Service request must be on auction before closing the auction');
      }
    }

    if (
      existingAuction.auctionType === AUCTION_TYPES.FORWARD &&
      !effectiveWinningBid &&
      existingAuction.availabilityId
    ) {
      if (winningBid) {
        await tx.bid.updateMany({
          where: {
            auctionId: existingAuction.id,
            status: BID_STATUSES.ACTIVE
          },
          data: {
            status: BID_STATUSES.REJECTED
          }
        });
      }
      await tx.assetAvailability.updateMany({
        where: {
          id: existingAuction.availabilityId,
          status: AVAILABILITY_STATUSES.RESERVED
        },
        data: {
          status: AVAILABILITY_STATUSES.AVAILABLE
        }
      });
    }

    let orderData = null;
    let createdOrderId = null;

    if (effectiveWinningBid) {
      orderData = buildOrderData(
        existingAuction,
        effectiveWinningBid,
        existingAuction.availabilityId || null,
        createAuctionOrderPaymentDeadline(now)
      );

      await tx.bid.updateMany({
        where: {
          auctionId: existingAuction.id,
          status: BID_STATUSES.ACTIVE,
          id: {
            not: effectiveWinningBid.id
          }
        },
        data: {
          status: BID_STATUSES.REJECTED
        }
      });

      await tx.bid.update({
        where: {
          id: effectiveWinningBid.id
        },
        data: {
          status: BID_STATUSES.WINNING
        }
      });

      const createdOrder = await tx.order.create({
        data: {
          ...orderData,
          specificationSnapshot: buildOrderSpecificationSnapshot({
            listing:
              existingAuction.auctionType === AUCTION_TYPES.FORWARD
                ? existingAuction.asset
                : effectiveWinningBid.asset,
            serviceRequest: existingAuction.serviceRequest,
            availability: existingAuction.availability,
            capturedAt: now
          }),
          timeline: {
            create: {
              targetType: PAYMENT_TARGET_TYPES.AUCTION_ORDER,
              eventType: ORDER_TIMELINE_EVENT_TYPES.CREATED,
              fromStatus: null,
              toStatus: ORDER_STATUSES.PENDING_PAYMENT,
              actorId: auth.userId,
              title: 'Auction order dibuat',
              message: `Auction order dibuat dari auction ${existingAuction.title} dan menunggu pembayaran.`,
              metadata: {
                auctionId: existingAuction.id,
                winningBidId: effectiveWinningBid.id,
                paymentExpiresAt: orderData.paymentExpiresAt.toISOString()
              }
            }
          }
        }
      });
      createdOrderId = createdOrder.id;
    }

    const closedAuction = await tx.auction.update({
      where: {
        id
      },
      data: {
        status: AUCTION_STATUSES.CLOSED,
        closedAt: now
      },
      include: auctionInclude
    });

    const notifications = [
      {
        userId: existingAuction.creatorId,
        type: NOTIFICATION_TYPES.AUCTION_CLOSED,
        title: 'Auction ditutup',
        message: `Auction ${existingAuction.title} sudah ditutup.`,
        referenceType: 'AUCTION',
        referenceId: existingAuction.id
      }
    ];

    if (orderData && createdOrderId) {
      notifications.push(
        {
          userId: orderData.buyerId,
          type: NOTIFICATION_TYPES.AUCTION_WINNER_SELECTED,
          title: 'Auction winner selected',
          message: `Pemenang auction ${existingAuction.title} sudah dipilih dengan nilai ${orderData.currency} ${Number(orderData.amount)}.`,
          referenceType: orderData.orderType,
          referenceId: createdOrderId
        },
        {
          userId: orderData.vendorId,
          type: NOTIFICATION_TYPES.AUCTION_WINNER_SELECTED,
          title: 'Auction winner selected',
          message: `Pemenang auction ${existingAuction.title} sudah dipilih dengan nilai ${orderData.currency} ${Number(orderData.amount)}.`,
          referenceType: orderData.orderType,
          referenceId: createdOrderId
        }
      );
    }

    await notificationService.createManyForUsers(tx, notifications);

    return closedAuction;
  });

  return serializeAuction(auction, auth);
}

async function selectWinner(id, auth, bidId) {
  const auction = await withAuctionLock(prisma, id, async (tx) => {
    const now = new Date();
    const existingAuction = await tx.auction.findUnique({
      where: {
        id
      },
      include: auctionInclude
    });

    if (!existingAuction) {
      throw new HttpError(404, 'Auction not found');
    }

    assertCanManageAuction(auth, existingAuction);

    if (existingAuction.auctionType !== AUCTION_TYPES.REVERSE) {
      throw new HttpError(409, 'Explicit winner selection is only available for reverse auction');
    }

    if (existingAuction.status === AUCTION_STATUSES.CLOSED && existingAuction.orders.length) {
      throw new HttpError(409, 'Auction winner has already been selected');
    }

    if (![AUCTION_STATUSES.SCHEDULED, AUCTION_STATUSES.OPEN].includes(existingAuction.status)) {
      throw new HttpError(409, 'Auction winner cannot be selected from its current status');
    }
    if (existingAuction.serviceRequest?.fulfillmentMode === 'MULTI_SELLER') {
      throw new HttpError(
        409,
        'Kebutuhan beberapa Seller memerlukan konfirmasi alokasi bersama, bukan pemilihan satu pemenang.'
      );
    }

    const winningBid = await tx.bid.findUnique({
      where: {
        id: bidId
      },
      include: {
        asset: auctionInclude.asset
      }
    });

    if (!winningBid || winningBid.auctionId !== existingAuction.id) {
      throw new HttpError(404, 'Bid not found for this auction');
    }

    if (winningBid.status !== BID_STATUSES.ACTIVE) {
      throw new HttpError(409, 'Only an active bid can be selected as winner');
    }
    if (winningBid.priceBasis === 'PER_UNIT') {
      throw new HttpError(
        409,
        'Penawaran per unit harus diproses melalui alokasi bersama agar jumlah dan total pembayaran benar.'
      );
    }

    await assertRequestCategory(tx, existingAuction.serviceRequest?.categoryId, 409);
    if (
      existingAuction.serviceRequest?.maxBudget !== null &&
      existingAuction.serviceRequest?.maxBudget !== undefined &&
      Number(winningBid.amount) > Number(existingAuction.serviceRequest.maxBudget)
    ) {
      throw new HttpError(409, 'Nilai penawaran melebihi anggaran maksimal kebutuhan.');
    }
    if (!winningBid.assetId) {
      throw new HttpError(
        409,
        'Penawaran ini belum memiliki aset. Minta Seller mengirim penawaran baru dengan aset atau listing yang dipilih.'
      );
    }

    if ((winningBid.offeredStartAt || existingAuction.serviceRequest.startAt) <= now) {
      throw new HttpError(
        409,
        'Waktu layanan telah lewat. Minta Seller mengajukan waktu penawaran yang baru.'
      );
    }

    // Listing before users, the order direct booking and allocation use: taking the users first
    // deadlocks with the same Buyer booking this listing at the same moment.
    await assertListingCommitment(tx, winningBid.assetId, true);
    await assertBookingActors(
      tx,
      existingAuction.creatorId,
      winningBid.bidderId,
      offerDeposit(winningBid, quantityOf(winningBid.quantity)).add(winningBid.amount),
      winningBid.currency
    );
    if (
      !winningBid.asset ||
      winningBid.asset.ownerId !== winningBid.bidderId ||
      ![ASSET_STATUSES.ACTIVE, ASSET_STATUSES.INVENTORY].includes(winningBid.asset.status) ||
      winningBid.asset.categoryId !== existingAuction.serviceRequest.categoryId
    ) {
      throw new HttpError(409, 'Listing penawaran tidak lagi aktif atau kategorinya telah berubah.');
    }
    assertRequestedQuantity(existingAuction.serviceRequest, winningBid.quantity);
    const quantityPeriods = offerPeriods(
      existingAuction.serviceRequest,
      {
        startAt: winningBid.offeredStartAt || existingAuction.serviceRequest.startAt,
        endAt: winningBid.offeredEndAt || existingAuction.serviceRequest.endAt
      },
      winningBid.quantity
    );
    const frozenPeriods = normalizePeriods(
      winningBid.quantityPeriods,
      winningBid.offeredStartAt || existingAuction.serviceRequest.startAt,
      winningBid.offeredEndAt || existingAuction.serviceRequest.endAt,
      winningBid.quantity
    );
    if (JSON.stringify(quantityPeriods) !== JSON.stringify(frozenPeriods)) {
      throw new HttpError(
        409,
        'Rincian jumlah penawaran tidak lagi sesuai kebutuhan. Minta Seller mengirim penawaran baru.'
      );
    }
    await assertTrackingSupply(tx, winningBid.asset, winningBid.offerSnapshot?.trackingMode ?? null);
    const selectedAvailability = await reserveReverseOfferRange(
      tx,
      winningBid.asset,
      winningBid.offeredStartAt || existingAuction.serviceRequest.startAt,
      winningBid.offeredEndAt || existingAuction.serviceRequest.endAt,
      winningBid.currency,
      winningBid.quantity,
      quantityPeriods
    );
    const availabilityId = selectedAvailability.id;

    const closedAuction = await tx.auction.updateMany({
      where: {
        id: existingAuction.id,
        status: {
          in: [AUCTION_STATUSES.SCHEDULED, AUCTION_STATUSES.OPEN]
        }
      },
      data: {
        status: AUCTION_STATUSES.CLOSED,
        closedAt: now
      }
    });

    if (closedAuction.count !== 1) {
      throw new HttpError(409, 'Auction winner has already been selected');
    }

    const closedServiceRequest = await tx.serviceRequest.updateMany({
      where: {
        id: existingAuction.serviceRequestId,
        status: SERVICE_REQUEST_STATUSES.ON_AUCTION,
        updatedAt: existingAuction.serviceRequest.updatedAt
      },
      data: {
        status: SERVICE_REQUEST_STATUSES.CLOSED,
        closedAt: now
      }
    });

    if (closedServiceRequest.count !== 1) {
      throw new HttpError(409, 'Service request is no longer available for winner selection');
    }

    await tx.bid.updateMany({
      where: {
        auctionId: existingAuction.id,
        status: BID_STATUSES.ACTIVE,
        id: {
          not: winningBid.id
        }
      },
      data: {
        status: BID_STATUSES.REJECTED
      }
    });

    await tx.bid.update({
      where: {
        id: winningBid.id
      },
      data: {
        status: BID_STATUSES.WINNING
      }
    });

    const orderData = buildOrderData(
      existingAuction,
      winningBid,
      availabilityId,
      new Date(
        Math.min(
          +createAuctionOrderPaymentDeadline(now),
          +(
            selectedAvailability.occupiedStartAt ||
            winningBid.offeredStartAt ||
            existingAuction.serviceRequest.startAt
          )
        )
      )
    );

    const createdOrder = await tx.order.create({
      data: {
        ...orderData,
        specificationSnapshot: buildOrderSpecificationSnapshot({
          listing: winningBid.asset,
          serviceRequest: existingAuction.serviceRequest,
          availability: selectedAvailability,
          offer: winningBid.offerSnapshot
            ? {
                ...winningBid.offerSnapshot,
                notes: winningBid.notes,
                startAt: winningBid.offeredStartAt?.toISOString(),
                endAt: winningBid.offeredEndAt?.toISOString()
              }
            : null,
          capturedAt: now
        }),
        timeline: {
          create: {
            targetType: PAYMENT_TARGET_TYPES.AUCTION_ORDER,
            eventType: ORDER_TIMELINE_EVENT_TYPES.CREATED,
            fromStatus: null,
            toStatus: ORDER_STATUSES.PENDING_PAYMENT,
            actorId: auth.userId,
            title: 'Auction order dibuat',
            message: `Auction order dibuat dari auction ${existingAuction.title} dan menunggu pembayaran.`,
            metadata: {
              auctionId: existingAuction.id,
              winningBidId: winningBid.id,
              paymentExpiresAt: orderData.paymentExpiresAt.toISOString()
            }
          }
        }
      }
    });

    const otherBidders = await tx.bid.findMany({
      where: { auctionId: existingAuction.id, bidderId: { not: orderData.vendorId } },
      select: { bidderId: true },
      distinct: ['bidderId']
    });

    await notificationService.createManyForUsers(tx, [
      {
        userId: orderData.buyerId,
        type: NOTIFICATION_TYPES.AUCTION_WINNER_SELECTED,
        title: 'Auction winner selected',
        message: `Pemenang auction ${existingAuction.title} sudah dipilih dengan nilai ${orderData.currency} ${Number(orderData.amount)}.`,
        referenceType: orderData.orderType,
        referenceId: createdOrder.id
      },
      {
        userId: orderData.vendorId,
        type: NOTIFICATION_TYPES.AUCTION_WINNER_SELECTED,
        title: 'Auction winner selected',
        message: `Pemenang auction ${existingAuction.title} sudah dipilih dengan nilai ${orderData.currency} ${Number(orderData.amount)}.`,
        referenceType: orderData.orderType,
        referenceId: createdOrder.id
      },
      // Sellers whose bids were not chosen hear about it instead of waiting on a closed request.
      ...otherBidders.map(({ bidderId }) => ({
        userId: bidderId,
        type: NOTIFICATION_TYPES.AUCTION_CLOSED,
        title: 'Penawaran tidak dipilih',
        message: `Buyer sudah memilih seller lain untuk ${existingAuction.title}. Terima kasih atas penawaran Anda.`,
        referenceType: 'AUCTION',
        referenceId: existingAuction.id
      }))
    ]);

    return tx.auction.findUnique({
      where: {
        id: existingAuction.id
      },
      include: auctionInclude
    });
  });

  return serializeAuction(auction, auth);
}

// A reverse auction that can no longer end in an award closes without a winner (business decision
// 2026-11-11, mentor ratification pending; docs/product/business-rules-and-ux-research.md).
// Bidding end alone never closes an auction that still has awardable offers: as in sourcing tools,
// the Buyer keeps the award decision until no offered start time is still in the future, because
// selectWinner refuses offers whose service start has passed. Returns what the scheduler must do:
//   'no_bids'  bidding has ended and nobody offered; the caller closes it with close()
//   'expired'  every active offer starts in the past; closed here, offers not selected
//   'skipped'  still awardable, already decided, or not a reverse auction
async function expireUnawardableReverseAuction(id, now = new Date()) {
  return withAuctionLock(prisma, id, async (tx) => {
    const auction = await tx.auction.findUnique({
      where: { id },
      include: {
        serviceRequest: true,
        orders: { select: { id: true } },
        orderGroup: { select: { id: true } }
      }
    });
    if (
      !auction ||
      auction.auctionType !== AUCTION_TYPES.REVERSE ||
      ![AUCTION_STATUSES.SCHEDULED, AUCTION_STATUSES.OPEN].includes(auction.status) ||
      auction.orders.length ||
      auction.orderGroup
    ) {
      return { action: 'skipped' };
    }
    const bids = await tx.bid.findMany({
      where: { auctionId: id, status: BID_STATUSES.ACTIVE },
      select: { id: true, bidderId: true, offeredStartAt: true }
    });
    if (!bids.length) return { action: auction.endAt <= now ? 'no_bids' : 'skipped' };
    const requestStart = auction.serviceRequest?.startAt;
    if (bids.some((bid) => (bid.offeredStartAt || requestStart) > now)) return { action: 'skipped' };

    await tx.bid.updateMany({
      where: { auctionId: id, status: BID_STATUSES.ACTIVE },
      data: { status: BID_STATUSES.REJECTED }
    });
    await tx.serviceRequest.updateMany({
      where: { id: auction.serviceRequestId, status: SERVICE_REQUEST_STATUSES.ON_AUCTION },
      data: { status: SERVICE_REQUEST_STATUSES.CLOSED, closedAt: now }
    });
    await tx.auction.update({
      where: { id },
      data: { status: AUCTION_STATUSES.CLOSED, closedAt: now }
    });
    const message = `Kebutuhan "${auction.title}" ditutup otomatis tanpa pemenang karena waktu mulai layanan pada semua penawaran sudah lewat.`;
    const recipients = [auction.creatorId, ...new Set(bids.map((bid) => bid.bidderId))];
    await notificationService.createManyForUsers(
      tx,
      recipients.map((userId) => ({
        userId,
        type: NOTIFICATION_TYPES.AUCTION_CLOSED,
        title: 'Kebutuhan ditutup tanpa pemenang',
        message,
        referenceType: 'AUCTION',
        referenceId: id
      }))
    );
    return { action: 'expired', rejectedBids: bids.length };
  });
}

module.exports = {
  buildOrderData,
  createAuctionOrderPaymentDeadline,
  cancel,
  close,
  create,
  expireUnawardableReverseAuction,
  getById,
  list,
  listMine,
  publish,
  selectWinner,
  update
};
