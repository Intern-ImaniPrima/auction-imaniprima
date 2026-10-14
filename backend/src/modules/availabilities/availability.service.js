const prisma = require('../../config/prisma');
const { Prisma } = require('@prisma/client');
const { ASSET_STATUSES, AVAILABILITY_STATUSES } = require('../../constants/assets');
const { ORDER_STATUSES } = require('../../constants/orders');
const { RENTAL_ORDER_STATUSES } = require('../../constants/rentals');
const HttpError = require('../../utils/http-error');
const { isRetryableTransactionError } = require('../../utils/transaction-lock');
const { assertCanManageAsset, isAdmin } = require('../assets/asset.service');
const {
  assertSellerEligible,
  resolveMarketplaceCurrency
} = require('../marketplace-config/marketplace-policy.service');
const { serializeAvailability } = require('./availability.serializer');
const { assertOperatingWindow } = require('./operating-hours');

const NON_OVERLAP_STATUSES = [
  AVAILABILITY_STATUSES.AVAILABLE,
  AVAILABILITY_STATUSES.RESERVED,
  AVAILABILITY_STATUSES.BLOCKED
];
const AVAILABILITY_OVERLAP_CONSTRAINT = 'asset_availabilities_no_active_schedule_overlap';
const AVAILABILITY_OVERLAP_MESSAGE = 'Availability overlaps with an existing schedule';
const AVAILABILITY_CONTENTION_MESSAGE = 'Availability is being processed by another request. Please retry';
const AVAILABLE_PRICE_MESSAGE = 'Available availability price must be greater than zero';

const availabilityManagementInclude = {
  asset: true,
  rentalOrders: {
    where: {
      status: {
        not: RENTAL_ORDER_STATUSES.CANCELLED
      }
    },
    select: {
      id: true
    },
    take: 1
  },
  orders: {
    where: {
      status: {
        not: ORDER_STATUSES.CANCELLED
      }
    },
    select: {
      id: true
    },
    take: 1
  }
};

function assertAvailabilityCanBeManaged(availability) {
  const hasActiveRental = (availability.rentalOrders?.length || 0) > 0;
  const hasActiveAuctionOrder = (availability.orders?.length || 0) > 0;

  if (availability.status === AVAILABILITY_STATUSES.RESERVED || hasActiveRental || hasActiveAuctionOrder) {
    throw new HttpError(409, 'Reserved or booked availability cannot be modified');
  }
}

function assertAvailabilityHasUsablePrice(status, priceAmount) {
  if (status !== AVAILABILITY_STATUSES.AVAILABLE) return;

  const normalizedPrice = Number(priceAmount);
  if (!Number.isFinite(normalizedPrice) || normalizedPrice <= 0) {
    throw new HttpError(400, AVAILABLE_PRICE_MESSAGE);
  }
}

function rethrowAvailabilityConstraintError(error) {
  if (error?.message?.includes(AVAILABILITY_OVERLAP_CONSTRAINT)) {
    throw new HttpError(409, AVAILABILITY_OVERLAP_MESSAGE);
  }

  if (isRetryableTransactionError(error)) {
    throw new HttpError(409, AVAILABILITY_CONTENTION_MESSAGE);
  }

  throw error;
}

async function getAssetOrThrow(assetId) {
  const asset = await prisma.asset.findUnique({
    where: {
      id: assetId
    }
  });

  if (!asset) {
    throw new HttpError(404, 'Asset not found');
  }

  return asset;
}

async function assertNoOverlap(assetId, startAt, endAt, excludeAvailabilityId = null) {
  const overlappingAvailability = await prisma.assetAvailability.findFirst({
    where: {
      assetId,
      id: excludeAvailabilityId
        ? {
            not: excludeAvailabilityId
          }
        : undefined,
      status: {
        in: NON_OVERLAP_STATUSES
      },
      startAt: {
        lt: endAt
      },
      endAt: {
        gt: startAt
      }
    }
  });

  if (overlappingAvailability) {
    throw new HttpError(409, AVAILABILITY_OVERLAP_MESSAGE);
  }
}

function buildAvailabilityData(payload) {
  const data = {};

  if (payload.startAt !== undefined) data.startAt = payload.startAt;
  if (payload.endAt !== undefined) data.endAt = payload.endAt;
  if (payload.status !== undefined) data.status = payload.status;
  if (payload.priceAmount !== undefined) data.priceAmount = payload.priceAmount;
  if (payload.currency !== undefined) data.currency = payload.currency;
  if (payload.notes !== undefined) data.notes = payload.notes || null;
  if (payload.operatingHours !== undefined) data.operatingHours = payload.operatingHours || Prisma.DbNull;

  return data;
}

async function updateAvailabilityIfUnchanged(availability, data, conflictMessage) {
  try {
    return await prisma.$transaction(async (tx) => {
      const updateResult = await tx.assetAvailability.updateMany({
        where: {
          id: availability.id,
          status: availability.status,
          updatedAt: availability.updatedAt
        },
        data
      });

      if (updateResult.count !== 1) {
        throw new HttpError(409, conflictMessage);
      }

      return tx.assetAvailability.findUnique({
        where: {
          id: availability.id
        }
      });
    });
  } catch (error) {
    return rethrowAvailabilityConstraintError(error);
  }
}

async function create(assetId, auth, user, payload) {
  const marketplaceConfig = await assertSellerEligible(user);
  const currency = await resolveMarketplaceCurrency(payload.currency, marketplaceConfig);

  const asset = await getAssetOrThrow(assetId);
  assertCanManageAsset(auth, asset);

  if (asset.status === ASSET_STATUSES.ARCHIVED) {
    throw new HttpError(409, 'Archived asset cannot receive new availability');
  }

  const status = payload.status || AVAILABILITY_STATUSES.AVAILABLE;
  const priceAmount = payload.priceAmount ?? asset.metadata?.rentalPricing?.unitPriceAmount;
  assertAvailabilityHasUsablePrice(status, priceAmount);
  assertOperatingWindow(payload.operatingHours, payload.startAt, payload.endAt);
  await assertNoOverlap(assetId, payload.startAt, payload.endAt);

  let availability;

  try {
    availability = await prisma.assetAvailability.create({
      data: {
        assetId,
        ...(payload.operatingHours ? { operatingHours: payload.operatingHours } : {}),
        status,
        startAt: payload.startAt,
        endAt: payload.endAt,
        priceAmount,
        currency,
        notes: payload.notes || null
      }
    });
  } catch (error) {
    rethrowAvailabilityConstraintError(error);
  }

  return serializeAvailability(availability);
}

async function list(assetId, auth, query) {
  const asset = await getAssetOrThrow(assetId);
  const canViewPrivate = isAdmin(auth) || asset.ownerId === auth.userId;

  if (asset.status !== ASSET_STATUSES.ACTIVE && !canViewPrivate) {
    throw new HttpError(403, 'Asset availability access is not allowed');
  }

  const page = query.page || 1;
  const limit = query.limit || 20;
  const where = {
    assetId
  };

  if (query.view === 'calendar') {
    where.status = {
      in: [AVAILABILITY_STATUSES.AVAILABLE, AVAILABILITY_STATUSES.RESERVED, AVAILABILITY_STATUSES.BLOCKED]
    };
    where.endAt = { gt: new Date() };
  } else if (query.status) {
    where.status = query.status;
  } else if (!canViewPrivate) {
    where.status = AVAILABILITY_STATUSES.AVAILABLE;
  }

  if (query.startFrom || query.startTo) {
    where.startAt = {};

    if (query.startFrom) {
      where.startAt.gte = query.startFrom;
    }

    if (query.startTo) {
      where.startAt.lte = query.startTo;
    }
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
      take: limit
    })
  ]);

  return {
    items: availabilities.map((item) => {
      if (query.view !== 'calendar' && canViewPrivate) return serializeAvailability(item);
      // Public calendar exposes supply states only, never reservation notes or participants.
      return {
        id: item.id,
        assetId: item.assetId,
        status: item.status,
        startAt: item.startAt,
        endAt: item.endAt,
        priceAmount: item.status === AVAILABILITY_STATUSES.AVAILABLE ? Number(item.priceAmount) : null,
        currency: item.currency,
        operatingHours: item.status === AVAILABILITY_STATUSES.AVAILABLE ? item.operatingHours || null : null
      };
    }),
    meta: {
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit)
    }
  };
}

async function update(assetId, availabilityId, auth, user, payload) {
  const availability = await prisma.assetAvailability.findUnique({
    where: {
      id: availabilityId
    },
    include: availabilityManagementInclude
  });

  if (!availability || availability.assetId !== assetId) {
    throw new HttpError(404, 'Availability not found');
  }

  assertCanManageAsset(auth, availability.asset);
  assertAvailabilityCanBeManaged(availability);

  let marketplaceConfig = null;

  if (!isAdmin(auth)) {
    marketplaceConfig = await assertSellerEligible(user);
  }

  const nextStartAt = payload.startAt || availability.startAt;
  const nextEndAt = payload.endAt || availability.endAt;
  const nextStatus = payload.status || availability.status;
  const nextPriceAmount = payload.priceAmount !== undefined ? payload.priceAmount : availability.priceAmount;

  if (nextEndAt <= nextStartAt) {
    throw new HttpError(400, 'End time must be after start time');
  }

  assertAvailabilityHasUsablePrice(nextStatus, nextPriceAmount);
  assertOperatingWindow(
    payload.operatingHours === undefined ? availability.operatingHours : payload.operatingHours,
    nextStartAt,
    nextEndAt
  );

  if (payload.currency !== undefined || payload.priceAmount !== undefined) {
    await resolveMarketplaceCurrency(payload.currency || availability.currency, marketplaceConfig);
  }

  if (NON_OVERLAP_STATUSES.includes(nextStatus)) {
    await assertNoOverlap(assetId, nextStartAt, nextEndAt, availabilityId);
  }

  const updatedAvailability = await updateAvailabilityIfUnchanged(
    availability,
    buildAvailabilityData(payload),
    'Availability changed while being updated. Please retry'
  );

  return serializeAvailability(updatedAvailability);
}

async function cancel(assetId, availabilityId, auth) {
  const availability = await prisma.assetAvailability.findUnique({
    where: {
      id: availabilityId
    },
    include: availabilityManagementInclude
  });

  if (!availability || availability.assetId !== assetId) {
    throw new HttpError(404, 'Availability not found');
  }

  assertCanManageAsset(auth, availability.asset);
  assertAvailabilityCanBeManaged(availability);

  const updatedAvailability = await updateAvailabilityIfUnchanged(
    availability,
    {
      status: AVAILABILITY_STATUSES.CANCELLED
    },
    'Availability changed while being cancelled. Please retry'
  );

  return serializeAvailability(updatedAvailability);
}

module.exports = {
  cancel,
  create,
  list,
  update
};
