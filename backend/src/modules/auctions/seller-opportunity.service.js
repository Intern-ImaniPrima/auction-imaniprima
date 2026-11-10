const prisma = require('../../config/prisma');
const { ASSET_STATUSES } = require('../../constants/assets');
const { AUCTION_STATUSES, AUCTION_TYPES } = require('../../constants/auctions');
const { assetInclude } = require('../assets/asset.serializer');
const { auctionInclude, serializeAuction } = require('./auction.serializer');

function assetMatchesRequest(asset, request) {
  if (!request) return false;
  return request.categoryId
    ? asset.categoryId === request.categoryId
    : asset.assetType === request.requestType;
}

function isUrgent(auction, now) {
  const remaining = auction.endAt.getTime() - now.getTime();
  return remaining > 0 && remaining <= 24 * 60 * 60 * 1000;
}

function sortOpportunities(opportunities, sort) {
  return [...opportunities].sort((left, right) => {
    if (sort === 'BUDGET_DESC') {
      return Number(right.auction.startingPrice) - Number(left.auction.startingPrice);
    }
    if (sort === 'NEWEST') {
      return right.auction.createdAt.getTime() - left.auction.createdAt.getTime();
    }
    return left.auction.endAt.getTime() - right.auction.endAt.getTime();
  });
}

function buildAuctionWhere(query, now = new Date()) {
  const where = {
    auctionType: AUCTION_TYPES.REVERSE,
    status: AUCTION_STATUSES.OPEN,
    startAt: { lte: now },
    endAt: { gt: now }
  };

  if (query.categoryId) {
    where.serviceRequest = { is: { categoryId: query.categoryId } };
  }

  if (query.q) {
    where.OR = [
      { title: { contains: query.q, mode: 'insensitive' } },
      { description: { contains: query.q, mode: 'insensitive' } },
      { serviceRequest: { is: { title: { contains: query.q, mode: 'insensitive' } } } },
      { serviceRequest: { is: { description: { contains: query.q, mode: 'insensitive' } } } },
      { serviceRequest: { is: { originLocation: { contains: query.q, mode: 'insensitive' } } } },
      {
        serviceRequest: { is: { destinationLocation: { contains: query.q, mode: 'insensitive' } } }
      },
      {
        serviceRequest: {
          is: { category: { is: { name: { contains: query.q, mode: 'insensitive' } } } }
        }
      },
      {
        serviceRequest: {
          is: { buyer: { is: { name: { contains: query.q, mode: 'insensitive' } } } }
        }
      }
    ];
  }

  return where;
}

async function list(auth, query) {
  const page = query.page || 1;
  const limit = query.limit || 6;
  const now = new Date();
  const [auctions, assets] = await Promise.all([
    prisma.auction.findMany({
      where: buildAuctionWhere(query, now),
      include: auctionInclude
    }),
    prisma.asset.findMany({
      where: {
        ownerId: auth.userId,
        status: { in: [ASSET_STATUSES.ACTIVE, ASSET_STATUSES.INVENTORY] }
      },
      include: assetInclude
    })
  ]);

  const opportunities = auctions.map((auction) => ({
    auction,
    eligibleListingCount: assets.filter((asset) => assetMatchesRequest(asset, auction.serviceRequest)).length
  }));
  const facets = {
    all: opportunities.length,
    matched: opportunities.filter((item) => item.eligibleListingCount > 0).length,
    urgent: opportunities.filter((item) => isUrgent(item.auction, now)).length
  };
  const filtered = opportunities.filter((item) => {
    if (query.filter === 'MATCHED') return item.eligibleListingCount > 0;
    if (query.filter === 'URGENT') return isUrgent(item.auction, now);
    return true;
  });
  const sorted = sortOpportunities(filtered, query.sort);
  const items = sorted.slice((page - 1) * limit, page * limit);

  return {
    items: items.map((item) => ({
      auction: serializeAuction(item.auction, auth),
      eligibleListingCount: item.eligibleListingCount
    })),
    meta: {
      page,
      limit,
      total: filtered.length,
      totalPages: Math.ceil(filtered.length / limit)
    },
    facets
  };
}

module.exports = {
  assetMatchesRequest,
  buildAuctionWhere,
  list,
  sortOpportunities
};
