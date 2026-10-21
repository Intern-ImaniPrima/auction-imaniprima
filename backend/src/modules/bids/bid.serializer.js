const { serializePeriods } = require('../../utils/quantity-periods');
const { serializeQuote } = require('./reverse-quote');

function decimalToNumber(value) {
  if (value === null || value === undefined) {
    return null;
  }

  return Number(value);
}

function serializeUserSummary(user) {
  if (!user) {
    return null;
  }

  return {
    id: user.id,
    name: user.name,
    email: user.email,
    verificationStatus: user.verificationStatus
  };
}

function serializeAuctionSummary(auction) {
  if (!auction) {
    return null;
  }

  return {
    id: auction.id,
    creatorId: auction.creatorId,
    assetId: auction.assetId,
    availabilityId: auction.availabilityId,
    serviceRequestId: auction.serviceRequestId,
    title: auction.title,
    auctionType: auction.auctionType,
    status: auction.status,
    startAt: auction.startAt,
    endAt: auction.endAt,
    startingPrice: decimalToNumber(auction.startingPrice),
    bidStepAmount: decimalToNumber(auction.bidStepAmount),
    currency: auction.currency
  };
}

function serializeAssetSummary(asset) {
  if (!asset) {
    return null;
  }

  return {
    id: asset.id,
    ownerId: asset.ownerId,
    categoryId: asset.categoryId,
    name: asset.name,
    assetType: asset.assetType,
    status: asset.status,
    baseLocation: asset.baseLocation,
    serviceArea: asset.serviceArea,
    totalQuantity: asset.totalQuantity ?? 1
  };
}

function serializeBid(bid) {
  return {
    id: bid.id,
    auctionId: bid.auctionId,
    bidderId: bid.bidderId,
    assetId: bid.assetId,
    amount: decimalToNumber(bid.amount),
    ...serializeQuote(bid),
    quantity: bid.quantity ?? 1,
    ...serializePeriods(bid),
    currency: bid.currency,
    status: bid.status,
    notes: bid.notes,
    offeredStartAt: bid.offeredStartAt || null,
    offeredEndAt: bid.offeredEndAt || null,
    offerSnapshot: bid.offerSnapshot || null,
    submittedAt: bid.submittedAt,
    withdrawnAt: bid.withdrawnAt,
    createdAt: bid.createdAt,
    updatedAt: bid.updatedAt,
    bidder: serializeUserSummary(bid.bidder),
    auction: serializeAuctionSummary(bid.auction),
    asset: serializeAssetSummary(bid.asset)
  };
}

const bidInclude = {
  bidder: {
    select: {
      id: true,
      name: true,
      email: true,
      verificationStatus: true
    }
  },
  auction: true,
  asset: true
};

const bidAuctionInclude = {
  asset: true,
  serviceRequest: {
    include: {
      requestedAttributeValues: {
        include: {
          categoryAttribute: {
            include: {
              attributeType: true
            }
          }
        }
      }
    }
  }
};

module.exports = {
  bidAuctionInclude,
  bidInclude,
  serializeBid
};
