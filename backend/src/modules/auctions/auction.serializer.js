const {
  serializeServiceRequest,
  serviceRequestInclude
} = require('../service-requests/service-request.serializer');
const { specificationListingInclude } = require('../orders/order-specification.service');

function decimalToNumber(value) {
  if (value === null || value === undefined) {
    return null;
  }

  return Number(value);
}

function serializeAssetSummary(asset) {
  if (!asset) {
    return null;
  }

  return {
    id: asset.id,
    ownerId: asset.ownerId,
    name: asset.name,
    totalQuantity: asset.totalQuantity ?? 1,
    assetType: asset.assetType,
    status: asset.status,
    baseLocation: asset.baseLocation,
    serviceArea: asset.serviceArea
  };
}

function serializeAvailabilitySummary(availability) {
  if (!availability) {
    return null;
  }

  return {
    id: availability.id,
    assetId: availability.assetId,
    status: availability.status,
    startAt: availability.startAt,
    endAt: availability.endAt,
    priceAmount: decimalToNumber(availability.priceAmount),
    currency: availability.currency
  };
}

function serializeCreatorSummary(creator) {
  if (!creator) {
    return null;
  }

  return {
    id: creator.id,
    name: creator.name,
    email: creator.email,
    verificationStatus: creator.verificationStatus
  };
}

function serializeServiceRequestSummary(serviceRequest) {
  if (!serviceRequest) {
    return null;
  }

  return serializeServiceRequest(serviceRequest);
}

function serializeOrderSummary(order) {
  if (!order) {
    return null;
  }

  return {
    id: order.id,
    orderType: order.orderType,
    winningBidId: order.winningBidId,
    buyerId: order.buyerId,
    vendorId: order.vendorId,
    amount: decimalToNumber(order.amount),
    quantity: order.quantity ?? 1,
    currency: order.currency,
    status: order.status,
    createdAt: order.createdAt
  };
}

function serializeAuction(auction) {
  return {
    id: auction.id,
    creatorId: auction.creatorId,
    assetId: auction.assetId,
    availabilityId: auction.availabilityId,
    serviceRequestId: auction.serviceRequestId,
    title: auction.title,
    description: auction.description,
    auctionType: auction.auctionType,
    status: auction.status,
    startAt: auction.startAt,
    endAt: auction.endAt,
    startingPrice: decimalToNumber(auction.startingPrice),
    reservePrice: decimalToNumber(auction.reservePrice),
    bidStepAmount: decimalToNumber(auction.bidStepAmount),
    currency: auction.currency,
    publishedAt: auction.publishedAt,
    cancelledAt: auction.cancelledAt,
    closedAt: auction.closedAt,
    createdAt: auction.createdAt,
    updatedAt: auction.updatedAt,
    asset: serializeAssetSummary(auction.asset),
    availability: serializeAvailabilitySummary(auction.availability),
    serviceRequest: serializeServiceRequestSummary(auction.serviceRequest),
    order: serializeOrderSummary(auction.order),
    creator: serializeCreatorSummary(auction.creator)
  };
}

const auctionInclude = {
  asset: {
    include: specificationListingInclude
  },
  availability: true,
  serviceRequest: {
    include: serviceRequestInclude
  },
  order: true,
  creator: {
    select: {
      id: true,
      name: true,
      email: true,
      verificationStatus: true
    }
  }
};

module.exports = {
  auctionInclude,
  serializeAuction
};
