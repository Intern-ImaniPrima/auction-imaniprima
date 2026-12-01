const {
  serializeServiceRequest,
  serviceRequestInclude
} = require('../service-requests/service-request.serializer');
const { specificationListingInclude } = require('../orders/order-specification.service');
const { canViewPrivateData } = require('../../utils/authorization');
const { serializeMarketplaceContact } = require('../../utils/marketplace-contact');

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

function serializeOrderSummary(order, auth) {
  if (!order || !(canViewPrivateData(auth, order.buyerId) || canViewPrivateData(auth, order.vendorId))) {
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

function sortedOrders(auction) {
  return [...(auction.orders || [])].sort(
    (left, right) =>
      new Date(left.createdAt || 0).getTime() - new Date(right.createdAt || 0).getTime() ||
      String(left.id).localeCompare(String(right.id))
  );
}

// The order a viewer may open from the auction: the single award, or a Seller's own share of a
// multi-Seller award. The Buyer of a group opens the group instead.
function visibleOrder(auction, auth) {
  const orders = sortedOrders(auction);
  const single = orders.find((order) => !order.orderGroupId);
  if (single) return single;
  return orders.find((order) => order.vendorId === auth?.userId) || null;
}

function visibleOrders(auction, auth) {
  const orders = sortedOrders(auction);
  return orders
    .filter((order) => canViewPrivateData(auth, order.buyerId) || canViewPrivateData(auth, order.vendorId))
    .map((order) => serializeOrderSummary(order, auth));
}

function serializeOrderGroupSummary(group, auth) {
  if (!group) return null;
  const orders = sortedOrders(group);
  if (canViewPrivateData(auth, group.buyerId)) {
    return {
      id: group.id,
      status: group.status,
      totalAmount: decimalToNumber(group.totalAmount),
      // totalAmount is the rent only (it is checked against the budget); deposits are charged too.
      depositAmount: orders.reduce((sum, order) => sum + (decimalToNumber(order.depositAmount) || 0), 0),
      currency: group.currency,
      paymentExpiresAt: group.paymentExpiresAt,
      orders: orders.map((order) => serializeOrderSummary(order, auth))
    };
  }
  // A chosen Seller sees their own shares without learning other Sellers' prices.
  const myOrders = orders.filter((order) => order.vendorId === auth?.userId);
  if (myOrders.length) {
    return {
      id: group.id,
      status: group.status,
      paymentExpiresAt: group.paymentExpiresAt,
      orders: myOrders.map((order) => serializeOrderSummary(order, auth))
    };
  }
  return null;
}

function serializeAuction(auction, auth) {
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
    serviceRequest: auction.serviceRequest ? serializeServiceRequest(auction.serviceRequest, auth) : null,
    order: serializeOrderSummary(visibleOrder(auction, auth), auth),
    myOrders: visibleOrders(auction, auth),
    orderGroup: serializeOrderGroupSummary(
      auction.orderGroup && { ...auction.orderGroup, orders: auction.orders },
      auth
    ),
    creator: serializeMarketplaceContact(auction.creator, auth)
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
  orders: true,
  orderGroup: true,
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
