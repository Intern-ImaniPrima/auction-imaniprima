const prisma = require('../../config/prisma');
const { AVAILABILITY_STATUSES } = require('../../constants/assets');
const { assetInclude, serializeAsset } = require('../assets/asset.serializer');
const { buildAttributeFilterConditions } = require('../assets/asset.service');
const { serializeAvailability } = require('../availabilities/availability.serializer');
const configService = require('../marketplace-config/marketplace-config.service');
const { publicListingWhere } = require('../marketplace-config/booking-eligibility.service');
const { inventoryCalendars } = require('../availabilities/inventory-capacity');
const { matchingInventory } = require('./rental-discovery.service');

function buildSlotWhere(query) {
  const now = new Date();
  const earliestStartAt = query.startFrom && query.startFrom > now ? query.startFrom : now;
  const priceAmount = {
    gt: 0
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

  if (query.bookingStartAt && query.bookingEndAt) {
    where.startAt = { lte: query.bookingStartAt };
    where.endAt = { gte: query.bookingEndAt };
    if (query.startFrom && query.bookingEndAt <= query.startFrom) where.id = { in: [] };
    if (query.startTo && query.bookingStartAt > query.startTo) where.id = { in: [] };
  }

  return where;
}

async function buildAssetWhere(auth, query) {
  const attributeFilterConditions = await buildAttributeFilterConditions(query);
  const where = {
    ...publicListingWhere(await configService.ensureConfig()),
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

async function listWithClient(client, auth, query) {
  const page = query.page || 1;
  const limit = query.limit || 6;
  const slotWhere = buildSlotWhere(query);
  const assetWhere = await buildAssetWhere(auth, query);
  if (query.bookingStartAt && query.bookingEndAt) {
    const discoveryWhere = { ...assetWhere };
    delete discoveryWhere.categoryId;
    const matching = await matchingInventory(client, discoveryWhere, slotWhere, query);
    assetWhere.id = { in: matching.assetIds };
    slotWhere.id = { in: matching.slotIds };
  }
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
  // Category navigation retains alternatives while results use the selected category.
  const categoryFacetWhere = { ...eligibleAssetWhere };
  delete categoryFacetWhere.categoryId;

  const [total, groupedSlots, availableSlotCount, verifiedListingCount, locations, categories] =
    await Promise.all([
      client.asset.count({ where: eligibleAssetWhere }),
      client.assetAvailability.groupBy({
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
      client.assetAvailability.count({ where: availabilityWhere }),
      client.asset.count({
        where: {
          ...eligibleAssetWhere,
          owner: { is: { status: 'ACTIVE', verificationStatus: 'VERIFIED' } }
        }
      }),
      client.asset.groupBy({
        by: ['baseLocation'],
        where: eligibleAssetWhere
      }),
      client.asset.groupBy({
        by: ['categoryId'],
        where: categoryFacetWhere,
        _count: {
          _all: true
        }
      })
    ]);

  const assetIds = groupedSlots.map((group) => group.assetId);
  const assets = assetIds.length
    ? await client.asset.findMany({
        where: {
          ...assetWhere,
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
  const enriched = await inventoryCalendars(client, assets);
  const assetsById = new Map(enriched.map((asset) => [asset.id, asset]));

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

async function list(auth, query) {
  if (query.bookingStartAt && query.bookingEndAt) {
    return prisma.$transaction((tx) => listWithClient(tx, auth, query), {
      isolationLevel: 'RepeatableRead',
      timeout: 15000
    });
  }
  return listWithClient(prisma, auth, query);
}

module.exports = {
  buildSlotWhere,
  catalogOrderBy,
  list
};
