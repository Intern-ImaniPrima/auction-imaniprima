const prisma = require('../../config/prisma');
const { ASSET_STATUSES, AVAILABILITY_STATUSES } = require('../../constants/assets');
const { assetInclude, serializeAsset } = require('../assets/asset.serializer');
const { buildAttributeFilterConditions } = require('../assets/asset.service');
const { serializeAvailability } = require('../availabilities/availability.serializer');

function buildSlotWhere(query) {
  const now = new Date();
  const earliestStartAt = query.startFrom && query.startFrom > now ? query.startFrom : now;
  const priceAmount = {
    not: null
  };

  if (query.minPrice !== undefined) priceAmount.gte = query.minPrice;
  if (query.maxPrice !== undefined) priceAmount.lte = query.maxPrice;

  const where = {
    status: AVAILABILITY_STATUSES.AVAILABLE,
    endAt: {
      gt: earliestStartAt
    },
    priceAmount
  };

  if (query.startTo) {
    where.startAt = { lte: query.startTo };
    if (query.startTo < earliestStartAt) where.id = { in: [] };
  }

  return where;
}

async function buildAssetWhere(auth, query) {
  const attributeFilterConditions = await buildAttributeFilterConditions(query);
  const where = {
    status: ASSET_STATUSES.ACTIVE,
    ownerId: {
      not: auth.userId
    }
  };

  if (query.categoryId) where.categoryId = query.categoryId;
  if (attributeFilterConditions.length > 0) where.AND = attributeFilterConditions;

  if (query.q) {
    where.OR = [
      { name: { contains: query.q, mode: 'insensitive' } },
      { description: { contains: query.q, mode: 'insensitive' } },
      { baseLocation: { contains: query.q, mode: 'insensitive' } },
      { serviceArea: { contains: query.q, mode: 'insensitive' } },
      { owner: { name: { contains: query.q, mode: 'insensitive' } } },
      { category: { is: { name: { contains: query.q, mode: 'insensitive' } } } }
    ];
  }

  return where;
}

function catalogOrderBy(sort) {
  if (sort === 'PRICE_ASC') {
    return [{ _min: { priceAmount: 'asc' } }, { assetId: 'asc' }];
  }

  if (sort === 'PRICE_DESC') {
    return [{ _min: { priceAmount: 'desc' } }, { assetId: 'asc' }];
  }

  return [{ _min: { startAt: 'asc' } }, { assetId: 'asc' }];
}

function categoryCounts(groups) {
  return Object.fromEntries(
    groups.filter((group) => group.categoryId).map((group) => [group.categoryId, group._count._all])
  );
}

async function list(auth, query) {
  const page = query.page || 1;
  const limit = query.limit || 6;
  const slotWhere = buildSlotWhere(query);
  const assetWhere = await buildAssetWhere(auth, query);
  const eligibleAssetWhere = {
    ...assetWhere,
    availabilities: {
      some: slotWhere
    }
  };
  const availabilityWhere = {
    ...slotWhere,
    asset: assetWhere
  };

  const [total, groupedSlots, availableSlotCount, verifiedListingCount, locations, categories] =
    await Promise.all([
      prisma.asset.count({ where: eligibleAssetWhere }),
      prisma.assetAvailability.groupBy({
        by: ['assetId'],
        where: availabilityWhere,
        _min: {
          startAt: true,
          priceAmount: true
        },
        orderBy: catalogOrderBy(query.sort),
        skip: (page - 1) * limit,
        take: limit
      }),
      prisma.assetAvailability.count({ where: availabilityWhere }),
      prisma.asset.count({
        where: {
          ...eligibleAssetWhere,
          owner: {
            verificationStatus: 'VERIFIED'
          }
        }
      }),
      prisma.asset.groupBy({
        by: ['baseLocation'],
        where: eligibleAssetWhere
      }),
      prisma.asset.groupBy({
        by: ['categoryId'],
        where: eligibleAssetWhere,
        _count: {
          _all: true
        }
      })
    ]);

  const assetIds = groupedSlots.map((group) => group.assetId);
  const assets = assetIds.length
    ? await prisma.asset.findMany({
        where: {
          id: {
            in: assetIds
          }
        },
        include: {
          ...assetInclude,
          availabilities: {
            where: slotWhere,
            orderBy: {
              startAt: 'asc'
            }
          }
        }
      })
    : [];
  const assetsById = new Map(assets.map((asset) => [asset.id, asset]));

  return {
    items: assetIds.flatMap((assetId) => {
      const asset = assetsById.get(assetId);
      if (!asset) return [];

      return [
        {
          asset: serializeAsset(asset),
          slots: asset.availabilities.map(serializeAvailability)
        }
      ];
    }),
    meta: {
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit)
    },
    facets: {
      availableSlotCount,
      verifiedListingCount,
      locationCount: locations.length,
      categoryCounts: categoryCounts(categories)
    }
  };
}

module.exports = {
  buildSlotWhere,
  catalogOrderBy,
  list
};
