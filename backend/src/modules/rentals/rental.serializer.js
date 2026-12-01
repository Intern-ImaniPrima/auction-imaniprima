const {
  serializeOrderTimelineEvent,
  timelineInclude
} = require('../order-timeline/order-timeline.serializer');
const { serializeAssetMedia } = require('../assets/asset.serializer');
const { serializeBuffer } = require('../availabilities/booking-buffer');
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

function serializeAssetSummary(asset) {
  if (!asset) {
    return null;
  }

  return {
    id: asset.id,
    ownerId: asset.ownerId,
    name: asset.name,
    totalQuantity: asset.totalQuantity ?? 1,
    sharedInventory: Boolean(asset.inventoryPoolId),
    ...serializeBuffer(asset),
    description: asset.description,
    assetType: asset.assetType,
    status: asset.status,
    baseLocation: asset.baseLocation,
    locationMode: asset.locationMode || LOCATION_MODES.FIXED,
    trackingEnabled: asset.locationMode === LOCATION_MODES.MOVING && asset.category?.trackingEnabled === true,
    serviceArea: asset.serviceArea,
    capacityValue: decimalToNumber(asset.capacityValue),
    capacityUnit: asset.capacityUnit,
    metadata: asset.metadata || null,
    category: asset.category
      ? {
          id: asset.category.id,
          name: asset.category.name,
          slug: asset.category.slug,
          durationUnit: asset.category.durationUnit,
          status: asset.category.status
        }
      : null,
    media: asset.media ? asset.media.map(serializeAssetMedia) : undefined,
    owner: serializeUserSummary(asset.owner)
  };
}

function serializeAvailabilitySummary(availability, { includeNotes = false } = {}) {
  if (!availability) {
    return null;
  }

  return {
    id: availability.id,
    assetId: availability.assetId,
    status: availability.status,
    quantity: availability.quantity ?? 1,
    ...serializePeriods(availability),
    ...(availability.capacitySegments ? { capacitySegments: availability.capacitySegments } : {}),
    ...serializeBuffer(availability),
    startAt: availability.startAt,
    endAt: availability.endAt,
    priceAmount: decimalToNumber(availability.priceAmount),
    currency: availability.currency,
    notes: includeNotes ? availability.notes : null,
    operatingHours: availability.operatingHours || null,
    asset: serializeAssetSummary(availability.asset)
  };
}

function serializeAvailableSlot(availability) {
  const result = serializeAvailabilitySummary(availability, { includeNotes: false });
  if (result.asset?.owner) result.asset.owner.email = null;
  return {
    ...result,
    createdAt: availability.createdAt,
    updatedAt: availability.updatedAt
  };
}

function serializeRentalOrder(rental, auth = null) {
  return {
    trackingMode: orderTrackingMode(rental),
    id: rental.id,
    buyerId: rental.buyerId,
    vendorId: rental.vendorId,
    assetId: rental.assetId,
    availabilityId: rental.availabilityId,
    bookingStartAt: rental.bookingStartAt,
    bookingEndAt: rental.bookingEndAt,
    unitPriceAmount: decimalToNumber(rental.unitPriceAmount),
    durationUnit: rental.durationUnit,
    billableUnits: rental.billableUnits,
    quantity: rental.quantity ?? 1,
    priceAmount: decimalToNumber(rental.priceAmount),
    depositAmount: decimalToNumber(rental.depositAmount) ?? 0,
    depositRefundedAt: rental.depositRefundedAt ?? null,
    currency: rental.currency,
    status: rental.status,
    notes: rental.notes,
    specificationSnapshot: rental.specificationSnapshot || null,
    paymentExpiresAt: rental.paymentExpiresAt,
    confirmedAt: rental.confirmedAt,
    sellerAcknowledgedAt: rental.sellerAcknowledgedAt || null,
    sellerAcknowledgementNote: rental.sellerAcknowledgementNote || null,
    cancelledAt: rental.cancelledAt,
    completedAt: rental.completedAt,
    createdAt: rental.createdAt,
    updatedAt: rental.updatedAt,
    buyer: serializeUserSummary(rental.buyer),
    vendor: serializeUserSummary(rental.vendor),
    asset: serializeAssetSummary(rental.asset),
    availability: serializeAvailabilitySummary(rental.availability),
    fulfillmentEvidence: rental.fulfillmentEvidence
      ? rental.fulfillmentEvidence.map((item) => serializeFulfillmentEvidence(item, auth))
      : undefined,
    timeline: rental.timeline
      ? rental.timeline.map((item) => serializeOrderTimelineEvent(item, auth))
      : undefined
  };
}

const rentalInclude = {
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
  asset: {
    include: {
      category: true,
      media: {
        orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }]
      }
    }
  },
  availability: true,
  fulfillmentEvidence: fulfillmentEvidenceInclude,
  timeline: timelineInclude
};

module.exports = {
  rentalInclude,
  serializeAvailableSlot,
  serializeRentalOrder
};
