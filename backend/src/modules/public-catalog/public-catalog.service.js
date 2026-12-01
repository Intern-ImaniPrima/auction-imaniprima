const prisma = require('../../config/prisma');
const catalog = require('../rentals/rental-catalog.service');
const {
  serializePublicListing,
  serializePublicListingDetail,
  serializePublicAuction
} = require('./public-catalog.serializer');
const { assetInclude, serializeAsset } = require('../assets/asset.serializer');
const { publicListingWhere } = require('../marketplace-config/booking-eligibility.service');
const configService = require('../marketplace-config/marketplace-config.service');
const availabilityService = require('../availabilities/availability.service');
const HttpError = require('../../utils/http-error');

async function list(query) {
  const result = await catalog.list(null, query);
  return { items: result.items.map(serializePublicListing), meta: result.meta, facets: result.facets };
}

async function categories(query = {}) {
  const page = query.page || 1;
  const limit = query.limit || 100;
  const where = { status: 'ACTIVE' };
  const [total, items] = await prisma.$transaction([
    prisma.category.count({ where }),
    prisma.category.findMany({
      where,
      orderBy: { name: 'asc' },
      take: limit,
      skip: (page - 1) * limit,
      select: {
        id: true,
        name: true,
        slug: true,
        description: true,
        durationUnit: true,
        status: true,
        attributes: {
          where: { isActive: true },
          orderBy: { sortOrder: 'asc' },
          select: {
            id: true,
            categoryId: true,
            attributeTypeId: true,
            label: true,
            isRequired: true,
            isFilterable: true,
            isActive: true,
            options: true,
            validation: true,
            sortOrder: true,
            attributeType: { select: { id: true, code: true, name: true, valueType: true, isActive: true } }
          }
        }
      }
    })
  ]);
  return { items, meta: { page, limit, total, totalPages: Math.ceil(total / limit) } };
}

async function publicAsset(id) {
  const asset = await prisma.asset.findFirst({
    where: { id, ...publicListingWhere(await configService.ensureConfig()) },
    include: assetInclude
  });
  if (!asset) throw new HttpError(404, 'Listing tidak ditemukan.');
  return asset;
}

async function detail(id) {
  return serializePublicListingDetail(serializeAsset(await publicAsset(id), null));
}

async function calendar(id, query) {
  await publicAsset(id);
  return availabilityService.list(id, null, { page: query.page, limit: query.limit, view: 'calendar' });
}

function auctionWhere(query = {}) {
  const now = new Date();
  return {
    auctionType: 'REVERSE',
    status: 'OPEN',
    publishedAt: { not: null },
    startAt: { lte: now },
    endAt: { gt: now },
    creator: { is: { status: 'ACTIVE' } },
    serviceRequest: {
      is: {
        status: 'ON_AUCTION',
        startAt: { gt: now },
        category: { is: { status: 'ACTIVE' } },
        ...(query.categoryId ? { categoryId: query.categoryId } : {})
      }
    },
    ...(query.q
      ? {
          OR: [
            { title: { contains: query.q, mode: 'insensitive' } },
            { serviceRequest: { is: { description: { contains: query.q, mode: 'insensitive' } } } }
          ]
        }
      : {})
  };
}
const publicAuctionInclude = { serviceRequest: { include: { category: true } } };

async function auctions(query) {
  const page = query.page || 1,
    limit = query.limit || 12;
  const where = auctionWhere(query);
  const [total, rows] = await prisma.$transaction([
    prisma.auction.count({ where }),
    prisma.auction.findMany({
      where,
      include: publicAuctionInclude,
      orderBy: [{ endAt: 'asc' }, { id: 'asc' }],
      skip: (page - 1) * limit,
      take: limit
    })
  ]);
  return {
    items: rows.map(serializePublicAuction),
    meta: { page, limit, total, totalPages: Math.ceil(total / limit) }
  };
}
async function auctionDetail(id) {
  const auction = await prisma.auction.findFirst({
    where: { id, ...auctionWhere() },
    include: publicAuctionInclude
  });
  if (!auction) throw new HttpError(404, 'Lelang tidak tersedia.');
  return serializePublicAuction(auction);
}

module.exports = { list, categories, detail, calendar, auctions, auctionDetail };
