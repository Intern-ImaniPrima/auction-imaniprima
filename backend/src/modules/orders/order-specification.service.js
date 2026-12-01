const { hasBuffer, bufferPolicy } = require('../availabilities/booking-buffer');
const { serializePeriods } = require('../../utils/quantity-periods');
const { serializeListingLocation } = require('../assets/listing-location');
const { trackingMode } = require('../tracking/tracking-policy');

function decimalToNumber(value) {
  if (value === null || value === undefined) {
    return null;
  }

  return Number(value);
}

function dateToIso(value) {
  if (!value) {
    return null;
  }

  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function cloneJson(value) {
  if (value === null || value === undefined) {
    return null;
  }

  return JSON.parse(JSON.stringify(value));
}

function serializeCategory(category) {
  if (!category) {
    return null;
  }

  return {
    id: category.id,
    name: category.name,
    slug: category.slug,
    durationUnit: category.durationUnit,
    status: category.status
  };
}

function serializeAttributeValue(attributeValue) {
  const categoryAttribute = attributeValue.categoryAttribute;
  const attributeType = categoryAttribute?.attributeType;

  return {
    categoryAttributeId: attributeValue.categoryAttributeId,
    label: categoryAttribute?.label || attributeValue.categoryAttributeId,
    isRequired: categoryAttribute?.isRequired ?? false,
    isFilterable: categoryAttribute?.isFilterable ?? false,
    isActive: categoryAttribute?.isActive ?? true,
    sortOrder: categoryAttribute?.sortOrder ?? 0,
    options: cloneJson(categoryAttribute?.options),
    validation: cloneJson(categoryAttribute?.validation),
    attributeType: attributeType
      ? {
          id: attributeType.id,
          code: attributeType.code,
          name: attributeType.name,
          valueType: attributeType.valueType
        }
      : null,
    value: cloneJson(attributeValue.value)
  };
}

function serializeAttributeValues(attributeValues = []) {
  return attributeValues
    .map(serializeAttributeValue)
    .sort(
      (left, right) =>
        left.sortOrder - right.sortOrder ||
        left.label.localeCompare(right.label) ||
        left.categoryAttributeId.localeCompare(right.categoryAttributeId)
    );
}

function serializeListing(listing) {
  if (!listing) {
    return null;
  }

  return {
    id: listing.id,
    categoryId: listing.categoryId || null,
    name: listing.name,
    description: listing.description || null,
    assetType: listing.assetType,
    status: listing.status,
    baseLocation: listing.baseLocation,
    ...serializeListingLocation(listing, true),
    trackingMode: trackingMode(listing),
    serviceArea: listing.serviceArea || null,
    capacityValue: decimalToNumber(listing.capacityValue),
    capacityUnit: listing.capacityUnit || null,
    totalQuantity: listing.totalQuantity ?? 1,
    metadata: cloneJson(listing.metadata),
    category: serializeCategory(listing.category),
    attributes: serializeAttributeValues(listing.attributeValues)
  };
}

function serializeServiceRequest(serviceRequest) {
  if (!serviceRequest) {
    return null;
  }

  return {
    id: serviceRequest.id,
    categoryId: serviceRequest.categoryId || null,
    requestType: serviceRequest.requestType,
    title: serviceRequest.title,
    description: serviceRequest.description || null,
    originLocation: serviceRequest.originLocation || null,
    destinationLocation: serviceRequest.destinationLocation || null,
    startAt: dateToIso(serviceRequest.startAt),
    endAt: dateToIso(serviceRequest.endAt),
    maxBudget: decimalToNumber(serviceRequest.maxBudget),
    quantity: serviceRequest.quantity ?? 1,
    ...serializePeriods(serviceRequest),
    maxQuantity: serviceRequest.maxQuantity ?? null,
    currency: serviceRequest.currency,
    status: serviceRequest.status,
    metadata: cloneJson(serviceRequest.metadata),
    category: serializeCategory(serviceRequest.category),
    attributes: serializeAttributeValues(serviceRequest.requestedAttributeValues)
  };
}

function serializeAvailability(availability) {
  if (!availability) {
    return null;
  }

  return {
    id: availability.id,
    assetId: availability.assetId,
    quantity: availability.quantity ?? 1,
    ...serializePeriods(availability),
    ...(hasBuffer(availability)
      ? {
          ...bufferPolicy(availability),
          occupiedStartAt: dateToIso(availability.occupiedStartAt),
          occupiedEndAt: dateToIso(availability.occupiedEndAt)
        }
      : {}),
    startAt: dateToIso(availability.startAt),
    endAt: dateToIso(availability.endAt),
    priceAmount: decimalToNumber(availability.priceAmount),
    currency: availability.currency,
    notes: availability.notes || null,
    ...(availability.operatingHours ? { operatingHours: availability.operatingHours } : {})
  };
}

function buildOrderSpecificationSnapshot({
  listing = null,
  serviceRequest = null,
  availability = null,
  offer = null,
  usageAddress = null,
  capturedAt = new Date()
}) {
  return {
    version: 1,
    capturedAt: dateToIso(capturedAt),
    listing: serializeListing(listing),
    request: serializeServiceRequest(serviceRequest),
    availability: serializeAvailability(availability),
    ...(usageAddress ? { usageAddress: cloneJson(usageAddress) } : {}),
    ...(offer ? { offer: cloneJson(offer) } : {})
  };
}

const specificationListingInclude = {
  category: true,
  attributeValues: {
    orderBy: {
      createdAt: 'asc'
    },
    include: {
      categoryAttribute: {
        include: {
          attributeType: true
        }
      }
    }
  }
};

module.exports = {
  buildOrderSpecificationSnapshot,
  specificationListingInclude
};
