const {
  serializeOrderTimelineEvent,
  timelineInclude
} = require('../order-timeline/order-timeline.serializer');
const { serializePeriods } = require('../../utils/quantity-periods');
const { LOCATION_MODES } = require('../assets/listing-location');
const { orderTrackingMode } = require('../tracking/tracking-policy');
const {
  fulfillmentEvidenceInclude,
  serializeFulfillmentEvidence
} = require('../fulfillment-evidence/fulfillment-evidence.serializer');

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
    title: auction.title,
    auctionType: auction.auctionType,
    status: auction.status,
    startAt: auction.startAt,
    endAt: auction.endAt
  };
}

function serializeBidSummary(bid) {
  if (!bid) {
    return null;
  }

  return {
    id: bid.id,
    bidderId: bid.bidderId,
    amount: decimalToNumber(bid.amount),
    quantity: bid.quantity ?? 1,
    ...serializePeriods(bid),
    currency: bid.currency,
    status: bid.status,
    submittedAt: bid.submittedAt
  };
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
    locationMode: asset.locationMode || LOCATION_MODES.FIXED,
    trackingEnabled: asset.locationMode === LOCATION_MODES.MOVING && asset.category?.trackingEnabled === true,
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
    ...serializePeriods(availability),
    startAt: availability.startAt,
    endAt: availability.endAt,
    priceAmount: decimalToNumber(availability.priceAmount),
    currency: availability.currency
  };
}

function serializeServiceRequestSummary(serviceRequest) {
  if (!serviceRequest) {
    return null;
  }

  return {
    id: serviceRequest.id,
    buyerId: serviceRequest.buyerId,
    requestType: serviceRequest.requestType,
    title: serviceRequest.title,
    status: serviceRequest.status,
    ...serializePeriods(serviceRequest),
    startAt: serviceRequest.startAt,
    endAt: serviceRequest.endAt,
    maxBudget: decimalToNumber(serviceRequest.maxBudget),
    currency: serviceRequest.currency
  };
}

function serializeOrder(order, auth = null) {
  return {
    trackingMode: orderTrackingMode(order),
    id: order.id,
    orderType: order.orderType,
    auctionId: order.auctionId,
    orderGroupId: order.orderGroupId || null,
    winningBidId: order.winningBidId,
    buyerId: order.buyerId,
    vendorId: order.vendorId,
    assetId: order.assetId,
    availabilityId: order.availabilityId,
    serviceRequestId: order.serviceRequestId,
    bookingStartAt: order.bookingStartAt,
    bookingEndAt: order.bookingEndAt,
    unitPriceAmount: decimalToNumber(order.unitPriceAmount),
    durationUnit: order.durationUnit,
    billableUnits: order.billableUnits,
    quantity: order.quantity ?? 1,
    amount: decimalToNumber(order.amount),
    depositAmount: decimalToNumber(order.depositAmount) ?? 0,
    depositRefundedAt: order.depositRefundedAt || null,
    currency: order.currency,
    status: order.status,
    notes: order.notes,
    specificationSnapshot: order.specificationSnapshot || null,
    paymentExpiresAt: order.paymentExpiresAt,
    confirmedAt: order.confirmedAt,
    sellerAcknowledgedAt: order.sellerAcknowledgedAt || null,
    sellerAcknowledgementNote: order.sellerAcknowledgementNote || null,
    cancelledAt: order.cancelledAt,
    completedAt: order.completedAt,
    createdAt: order.createdAt,
    updatedAt: order.updatedAt,
    buyer: serializeUserSummary(order.buyer),
    vendor: serializeUserSummary(order.vendor),
    auction: serializeAuctionSummary(order.auction),
    winningBid: serializeBidSummary(order.winningBid),
    asset: serializeAssetSummary(order.asset),
    availability: serializeAvailabilitySummary(order.availability),
    serviceRequest: serializeServiceRequestSummary(order.serviceRequest),
    fulfillmentEvidence: order.fulfillmentEvidence
      ? order.fulfillmentEvidence.map((item) => serializeFulfillmentEvidence(item, auth))
      : undefined,
    timeline: order.timeline
      ? order.timeline.map((item) => serializeOrderTimelineEvent(item, auth))
      : undefined
  };
}

const orderInclude = {
  buyer: {
    select: {
      id: true,
      name: true,
      email: true,
      verificationStatus: true
    }
  },
  vendor: {
    select: {
      id: true,
      name: true,
      email: true,
      verificationStatus: true
    }
  },
  auction: true,
  winningBid: true,
  asset: { include: { category: { select: { trackingEnabled: true } } } },
  availability: true,
  serviceRequest: true,
  fulfillmentEvidence: fulfillmentEvidenceInclude,
  timeline: timelineInclude
};

module.exports = {
  orderInclude,
  serializeOrder
};
