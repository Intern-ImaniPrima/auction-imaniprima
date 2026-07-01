const prisma = require('../../config/prisma');
const { ASSET_STATUSES, AVAILABILITY_STATUSES } = require('../../constants/assets');
const HttpError = require('../../utils/http-error');
const { assertCanManageAsset, assertVerifiedVendor, isAdmin } = require('../assets/asset.service');
const { serializeAvailability } = require('./availability.serializer');

const NON_OVERLAP_STATUSES = [
  AVAILABILITY_STATUSES.AVAILABLE,
  AVAILABILITY_STATUSES.RESERVED,
  AVAILABILITY_STATUSES.BLOCKED
];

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
    throw new HttpError(409, 'Availability overlaps with an existing schedule');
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

  return data;
}

async function create(assetId, auth, user, payload) {
  assertVerifiedVendor(user);

  const asset = await getAssetOrThrow(assetId);
  assertCanManageAsset(auth, asset);

  if (asset.status === ASSET_STATUSES.ARCHIVED) {
    throw new HttpError(409, 'Archived asset cannot receive new availability');
  }

  await assertNoOverlap(assetId, payload.startAt, payload.endAt);

  const availability = await prisma.assetAvailability.create({
    data: {
      assetId,
      status: payload.status || AVAILABILITY_STATUSES.AVAILABLE,
      startAt: payload.startAt,
      endAt: payload.endAt,
      priceAmount: payload.priceAmount,
      currency: payload.currency,
      notes: payload.notes || null
    }
  });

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

  if (query.status) {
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
    items: availabilities.map(serializeAvailability),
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
    include: {
      asset: true
    }
  });

  if (!availability || availability.assetId !== assetId) {
    throw new HttpError(404, 'Availability not found');
  }

  assertCanManageAsset(auth, availability.asset);

  if (!isAdmin(auth)) {
    assertVerifiedVendor(user);
  }

  const nextStartAt = payload.startAt || availability.startAt;
  const nextEndAt = payload.endAt || availability.endAt;
  const nextStatus = payload.status || availability.status;

  if (nextEndAt <= nextStartAt) {
    throw new HttpError(400, 'End time must be after start time');
  }

  if (NON_OVERLAP_STATUSES.includes(nextStatus)) {
    await assertNoOverlap(assetId, nextStartAt, nextEndAt, availabilityId);
  }

  const updatedAvailability = await prisma.assetAvailability.update({
    where: {
      id: availabilityId
    },
    data: buildAvailabilityData(payload)
  });

  return serializeAvailability(updatedAvailability);
}

async function cancel(assetId, availabilityId, auth) {
  const availability = await prisma.assetAvailability.findUnique({
    where: {
      id: availabilityId
    },
    include: {
      asset: true
    }
  });

  if (!availability || availability.assetId !== assetId) {
    throw new HttpError(404, 'Availability not found');
  }

  assertCanManageAsset(auth, availability.asset);

  const updatedAvailability = await prisma.assetAvailability.update({
    where: {
      id: availabilityId
    },
    data: {
      status: AVAILABILITY_STATUSES.CANCELLED
    }
  });

  return serializeAvailability(updatedAvailability);
}

module.exports = {
  cancel,
  create,
  list,
  update
};
