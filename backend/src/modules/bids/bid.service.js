const prisma = require('../../config/prisma');
const { ASSET_STATUSES, AVAILABILITY_STATUSES } = require('../../constants/assets');
const { AUCTION_STATUSES, AUCTION_TYPES } = require('../../constants/auctions');
const { BID_STATUSES } = require('../../constants/bids');
const { ATTRIBUTE_VALUE_TYPES } = require('../../constants/marketplace');
const { NOTIFICATION_TYPES } = require('../../constants/notifications');
const HttpError = require('../../utils/http-error');
const { withAuctionLock } = require('../../utils/transaction-lock');
const { isAdmin } = require('../assets/asset.service');
const {
  assertBuyerEligible,
  assertSellerEligible,
  resolveMarketplaceCurrency
} = require('../marketplace-config/marketplace-policy.service');
const notificationService = require('../notifications/notification.service');
const { bidAuctionInclude, bidInclude, serializeBid } = require('./bid.serializer');

const MIN_PRICE_INCREMENT = 0.01;

function toNumber(value) {
  return Number(value);
}

function formatMoney(value) {
  return value.toFixed(2);
}

function assertCanViewBid(auth, bid) {
  if (isAdmin(auth) || bid.bidderId === auth.userId || bid.auction.creatorId === auth.userId) {
    return;
  }

  throw new HttpError(403, 'Bid access is not allowed');
}

function assertCanWithdrawBid(auth, bid) {
  if (isAdmin(auth) || bid.bidderId === auth.userId) {
    return;
  }

  throw new HttpError(403, 'Bid withdrawal is not allowed');
}

function assertAuctionAcceptsBids(auction, now = new Date()) {
  if (auction.status !== AUCTION_STATUSES.OPEN) {
    throw new HttpError(409, 'Auction must be open before accepting bids');
  }

  if (auction.startAt > now) {
    throw new HttpError(409, 'Auction has not started yet');
  }

  if (auction.endAt <= now) {
    throw new HttpError(409, 'Auction window has already ended');
  }
}

async function assertBidderCanBid(auth, user, auction, amount, currency) {
  if (auction.creatorId === auth.userId) {
    throw new HttpError(409, 'Auction creator cannot bid on their own auction');
  }

  if (auction.auctionType === AUCTION_TYPES.FORWARD) {
    return assertBuyerEligible(user, amount, currency);
  }

  return assertSellerEligible(user);
}

function assertBidCurrency(currency, auction) {
  if (currency !== auction.currency) {
    throw new HttpError(400, 'Bid currency must match auction currency');
  }
}

function resolveBidStep(auction) {
  if (!auction.bidStepAmount) {
    return MIN_PRICE_INCREMENT;
  }

  return Math.max(toNumber(auction.bidStepAmount), MIN_PRICE_INCREMENT);
}

function assertForwardBidAmount(amount, auction, bestBid) {
  if (!bestBid) {
    const startingPrice = toNumber(auction.startingPrice);

    if (amount < startingPrice) {
      throw new HttpError(409, `Forward bid must be at least ${formatMoney(startingPrice)}`);
    }

    return;
  }

  const minimumAmount = toNumber(bestBid.amount) + resolveBidStep(auction);

  if (amount < minimumAmount) {
    throw new HttpError(409, `Forward bid must be at least ${formatMoney(minimumAmount)}`);
  }
}

function assertReverseBidAmount(amount, auction, bestBid) {
  if (!bestBid) {
    const startingPrice = toNumber(auction.startingPrice);

    if (amount > startingPrice) {
      throw new HttpError(409, `Reverse bid must be at most ${formatMoney(startingPrice)}`);
    }

    return;
  }

  const maximumAmount = toNumber(bestBid.amount) - resolveBidStep(auction);

  if (amount > maximumAmount) {
    throw new HttpError(409, `Reverse bid must be at most ${formatMoney(maximumAmount)}`);
  }
}

function assertBidAmount(payload, auction, bestBid) {
  const amount = toNumber(payload.amount);

  if (auction.auctionType === AUCTION_TYPES.FORWARD) {
    assertForwardBidAmount(amount, auction, bestBid);
    return;
  }

  assertReverseBidAmount(amount, auction, bestBid);
}

function normalizeComparableText(value) {
  if (value === null || value === undefined) {
    return '';
  }

  return String(value).trim().toLowerCase();
}

function assertTextCompatible(assetValue, requestedValue, label) {
  const assetText = normalizeComparableText(assetValue.normalizedText ?? assetValue.value);
  const requestedText = normalizeComparableText(requestedValue.normalizedText ?? requestedValue.value);

  if (
    !assetText ||
    !requestedText ||
    (!assetText.includes(requestedText) && !requestedText.includes(assetText))
  ) {
    throw new HttpError(409, `Bid asset does not satisfy requested attribute "${label}"`);
  }
}

function assertNumberCompatible(assetValue, requestedValue, label) {
  const assetNumber = toNumber(assetValue.normalizedNumber ?? assetValue.value);
  const requestedNumber = toNumber(requestedValue.normalizedNumber ?? requestedValue.value);

  if (!Number.isFinite(assetNumber) || !Number.isFinite(requestedNumber) || assetNumber < requestedNumber) {
    throw new HttpError(409, `Bid asset does not satisfy requested attribute "${label}"`);
  }
}

function assertBooleanCompatible(assetValue, requestedValue, label) {
  const assetBoolean = assetValue.normalizedBoolean;
  const requestedBoolean = requestedValue.normalizedBoolean;

  if (assetBoolean !== requestedBoolean) {
    throw new HttpError(409, `Bid asset does not satisfy requested attribute "${label}"`);
  }
}

function assertAssetAttributeCompatible(assetAttributeValue, requestedAttributeValue) {
  const categoryAttribute = requestedAttributeValue.categoryAttribute;
  const valueType = categoryAttribute.attributeType.valueType;

  if (valueType === ATTRIBUTE_VALUE_TYPES.NUMBER) {
    assertNumberCompatible(assetAttributeValue, requestedAttributeValue, categoryAttribute.label);
    return;
  }

  if (valueType === ATTRIBUTE_VALUE_TYPES.BOOLEAN) {
    assertBooleanCompatible(assetAttributeValue, requestedAttributeValue, categoryAttribute.label);
    return;
  }

  assertTextCompatible(assetAttributeValue, requestedAttributeValue, categoryAttribute.label);
}

function assertAssetMatchesServiceRequest(asset, serviceRequest) {
  if (!serviceRequest?.categoryId) {
    return;
  }

  if (asset.categoryId !== serviceRequest.categoryId) {
    throw new HttpError(409, 'Bid asset category must match service request category');
  }

  const assetValuesByAttributeId = new Map(
    asset.attributeValues.map((attributeValue) => [attributeValue.categoryAttributeId, attributeValue])
  );

  for (const requestedAttributeValue of serviceRequest.requestedAttributeValues || []) {
    const assetAttributeValue = assetValuesByAttributeId.get(requestedAttributeValue.categoryAttributeId);

    if (!assetAttributeValue) {
      throw new HttpError(
        409,
        `Bid asset does not provide requested attribute "${requestedAttributeValue.categoryAttribute.label}"`
      );
    }

    assertAssetAttributeCompatible(assetAttributeValue, requestedAttributeValue);
  }
}

async function assertAssetAvailableForServiceRequest(asset, serviceRequest, client = prisma) {
  const matchingAvailability = await client.assetAvailability.findFirst({
    where: {
      assetId: asset.id,
      status: AVAILABILITY_STATUSES.AVAILABLE,
      startAt: {
        lte: serviceRequest.startAt
      },
      endAt: {
        gte: serviceRequest.endAt
      }
    }
  });

  if (!matchingAvailability) {
    throw new HttpError(409, 'Bid asset is not available for the requested schedule');
  }
}

async function getBidAssetForReverseAuction(auth, payload, auction, client = prisma) {
  if (auction.auctionType === AUCTION_TYPES.FORWARD) {
    if (payload.assetId) {
      throw new HttpError(400, 'Bid asset is only allowed for reverse auction');
    }

    return null;
  }

  if (!payload.assetId) {
    if (auction.serviceRequest?.categoryId) {
      throw new HttpError(400, 'assetId is required for categorized reverse auction bids');
    }

    return null;
  }

  const asset = await client.asset.findUnique({
    where: {
      id: payload.assetId
    },
    include: {
      attributeValues: {
        include: {
          categoryAttribute: {
            include: {
              attributeType: true
            }
          }
        }
      }
    }
  });

  if (!asset) {
    throw new HttpError(404, 'Asset not found');
  }

  if (asset.ownerId !== auth.userId) {
    throw new HttpError(403, 'Bid asset must belong to the bidding vendor');
  }

  if (asset.status !== ASSET_STATUSES.ACTIVE) {
    throw new HttpError(409, 'Bid asset must be active');
  }

  assertAssetMatchesServiceRequest(asset, auction.serviceRequest);
  await assertAssetAvailableForServiceRequest(asset, auction.serviceRequest, client);

  return asset;
}

async function getAuctionForBid(auctionId, client = prisma) {
  const auction = await client.auction.findUnique({
    where: {
      id: auctionId
    },
    include: bidAuctionInclude
  });

  if (!auction) {
    throw new HttpError(404, 'Auction not found');
  }

  return auction;
}

async function getBestActiveBid(auction, client = prisma) {
  return client.bid.findFirst({
    where: {
      auctionId: auction.id,
      status: BID_STATUSES.ACTIVE
    },
    orderBy: {
      amount: auction.auctionType === AUCTION_TYPES.FORWARD ? 'desc' : 'asc'
    }
  });
}

async function create(auth, user, payload) {
  const auctionPreview = await getAuctionForBid(payload.auctionId);
  const requestedCurrency = payload.currency || auctionPreview.currency;
  assertAuctionAcceptsBids(auctionPreview);
  const marketplaceConfig = await assertBidderCanBid(
    auth,
    user,
    auctionPreview,
    payload.amount,
    requestedCurrency
  );
  const currency = await resolveMarketplaceCurrency(requestedCurrency, marketplaceConfig);
  assertBidCurrency(currency, auctionPreview);

  const bid = await withAuctionLock(prisma, payload.auctionId, async (tx) => {
    const auction = await getAuctionForBid(payload.auctionId, tx);
    assertAuctionAcceptsBids(auction);
    assertBidCurrency(currency, auction);

    if (auction.creatorId === auth.userId) {
      throw new HttpError(409, 'Auction creator cannot bid on their own auction');
    }

    const bidAsset = await getBidAssetForReverseAuction(auth, payload, auction, tx);
    const bestBid = await getBestActiveBid(auction, tx);
    assertBidAmount(payload, auction, bestBid);

    const createdBid = await tx.bid.create({
      data: {
        auctionId: auction.id,
        bidderId: auth.userId,
        assetId: bidAsset?.id || null,
        amount: payload.amount,
        currency,
        notes: payload.notes || null
      },
      include: bidInclude
    });

    await notificationService.createManyForUsers(tx, [
      {
        userId: auction.creatorId,
        type: NOTIFICATION_TYPES.BID_SUBMITTED,
        title: 'Bid baru masuk',
        message: `Bid ${createdBid.currency} ${toNumber(createdBid.amount)} masuk untuk auction ${auction.title}.`,
        referenceType: 'AUCTION',
        referenceId: auction.id
      },
      {
        userId: createdBid.bidderId,
        type: NOTIFICATION_TYPES.BID_SUBMITTED,
        title: 'Bid berhasil dikirim',
        message: `Bid ${createdBid.currency} ${toNumber(createdBid.amount)} berhasil dikirim untuk auction ${auction.title}.`,
        referenceType: 'AUCTION',
        referenceId: auction.id
      }
    ]);

    return createdBid;
  });

  return serializeBid(bid);
}

async function list(query, auth) {
  const page = query.page || 1;
  const limit = query.limit || 20;
  const where = {};
  let auction = null;

  if (query.auctionId) {
    auction = await getAuctionForBid(query.auctionId);
    where.auctionId = auction.id;

    if (!isAdmin(auth) && auction.creatorId !== auth.userId) {
      where.bidderId = auth.userId;
    }
  } else if (!isAdmin(auth)) {
    where.bidderId = auth.userId;
  }

  if (query.status) {
    where.status = query.status;
  }

  const orderBy = auction
    ? [
        {
          amount: auction.auctionType === AUCTION_TYPES.FORWARD ? 'desc' : 'asc'
        },
        {
          submittedAt: 'asc'
        }
      ]
    : {
        submittedAt: 'desc'
      };

  const [total, bids] = await prisma.$transaction([
    prisma.bid.count({
      where
    }),
    prisma.bid.findMany({
      where,
      orderBy,
      skip: (page - 1) * limit,
      take: limit,
      include: bidInclude
    })
  ]);

  return {
    items: bids.map(serializeBid),
    meta: {
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit)
    }
  };
}

async function listMine(auth, query) {
  const page = query.page || 1;
  const limit = query.limit || 20;
  const baseWhere = {
    bidderId: auth.userId
  };

  if (query.auctionId) {
    baseWhere.auctionId = query.auctionId;
  }

  if (query.q) {
    baseWhere.OR = [
      { notes: { contains: query.q, mode: 'insensitive' } },
      { auction: { is: { title: { contains: query.q, mode: 'insensitive' } } } },
      {
        auction: {
          is: {
            serviceRequest: { is: { title: { contains: query.q, mode: 'insensitive' } } }
          }
        }
      },
      { asset: { is: { name: { contains: query.q, mode: 'insensitive' } } } }
    ];
  }

  const where = query.status ? { ...baseWhere, status: query.status } : baseWhere;
  const orderByBySort = {
    NEWEST: [{ submittedAt: 'desc' }, { id: 'desc' }],
    OLDEST: [{ submittedAt: 'asc' }, { id: 'asc' }],
    AMOUNT_ASC: [{ amount: 'asc' }, { submittedAt: 'desc' }],
    AMOUNT_DESC: [{ amount: 'desc' }, { submittedAt: 'desc' }]
  };
  const orderBy = orderByBySort[query.sort] || orderByBySort.NEWEST;

  const [total, bids, statusGroups] = await prisma.$transaction([
    prisma.bid.count({ where }),
    prisma.bid.findMany({
      where,
      orderBy,
      skip: (page - 1) * limit,
      take: limit,
      include: bidInclude
    }),
    prisma.bid.groupBy({
      by: ['status'],
      where: baseWhere,
      _count: { _all: true }
    })
  ]);
  const facets = Object.fromEntries(Object.values(BID_STATUSES).map((status) => [status, 0]));

  for (const group of statusGroups) {
    facets[group.status] = group._count._all;
  }

  return {
    items: bids.map(serializeBid),
    meta: {
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit)
    },
    facets: {
      all: Object.values(facets).reduce((sum, count) => sum + count, 0),
      ...facets
    }
  };
}

async function getById(id, auth) {
  const bid = await prisma.bid.findUnique({
    where: {
      id
    },
    include: bidInclude
  });

  if (!bid) {
    throw new HttpError(404, 'Bid not found');
  }

  assertCanViewBid(auth, bid);

  return serializeBid(bid);
}

async function withdraw(id, auth) {
  const existingBid = await prisma.bid.findUnique({
    where: {
      id
    },
    include: bidInclude
  });

  if (!existingBid) {
    throw new HttpError(404, 'Bid not found');
  }

  assertCanWithdrawBid(auth, existingBid);

  if (existingBid.status !== BID_STATUSES.ACTIVE) {
    throw new HttpError(409, 'Only active bids can be withdrawn');
  }

  assertAuctionAcceptsBids(existingBid.auction);

  const bid = await prisma.$transaction(async (tx) => {
    const updatedBid = await tx.bid.update({
      where: {
        id
      },
      data: {
        status: BID_STATUSES.WITHDRAWN,
        withdrawnAt: new Date()
      },
      include: bidInclude
    });

    await notificationService.createManyForUsers(tx, [
      {
        userId: updatedBid.auction.creatorId,
        type: NOTIFICATION_TYPES.BID_WITHDRAWN,
        title: 'Bid ditarik',
        message: `Bid ${updatedBid.currency} ${toNumber(updatedBid.amount)} ditarik dari auction ${updatedBid.auction.title}.`,
        referenceType: 'AUCTION',
        referenceId: updatedBid.auctionId
      },
      {
        userId: updatedBid.bidderId,
        type: NOTIFICATION_TYPES.BID_WITHDRAWN,
        title: 'Bid ditarik',
        message: `Bid ${updatedBid.currency} ${toNumber(updatedBid.amount)} berhasil ditarik.`,
        referenceType: 'AUCTION',
        referenceId: updatedBid.auctionId
      }
    ]);

    return updatedBid;
  });

  return serializeBid(bid);
}

module.exports = {
  create,
  getById,
  list,
  listMine,
  withdraw
};
