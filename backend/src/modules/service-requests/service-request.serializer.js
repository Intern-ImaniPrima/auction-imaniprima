const { serializePeriods } = require('../../utils/quantity-periods');
const { serializeFulfillmentMode } = require('../bids/reverse-quote');

function decimalToNumber(value) {
  if (value === null || value === undefined) {
    return null;
  }

  return Number(value);
}

function serializeBuyerSummary(buyer) {
  if (!buyer) {
    return null;
  }

  return {
    id: buyer.id,
    name: buyer.name,
    email: buyer.email,
    verificationStatus: buyer.verificationStatus
  };
}

function serializeCategory(category) {
  if (!category) {
    return null;
  }

  return {
    id: category.id,
    name: category.name,
    slug: category.slug,
    description: category.description,
    durationUnit: category.durationUnit,
    status: category.status
  };
}

function serializeAttributeType(attributeType) {
  if (!attributeType) {
    return null;
  }

  return {
    id: attributeType.id,
    code: attributeType.code,
    name: attributeType.name,
    valueType: attributeType.valueType
  };
}

function serializeCategoryAttribute(categoryAttribute) {
  if (!categoryAttribute) {
    return null;
  }

  return {
    id: categoryAttribute.id,
    categoryId: categoryAttribute.categoryId,
    attributeTypeId: categoryAttribute.attributeTypeId,
    label: categoryAttribute.label,
    isRequired: categoryAttribute.isRequired,
    isFilterable: categoryAttribute.isFilterable,
    isActive: categoryAttribute.isActive ?? true,
    options: categoryAttribute.options || null,
    validation: categoryAttribute.validation || null,
    sortOrder: categoryAttribute.sortOrder,
    attributeType: serializeAttributeType(categoryAttribute.attributeType)
  };
}

function serializeJobRequestAttributeValue(attributeValue) {
  return {
    id: attributeValue.id,
    serviceRequestId: attributeValue.serviceRequestId,
    categoryAttributeId: attributeValue.categoryAttributeId,
    value: attributeValue.value,
    normalizedText: attributeValue.normalizedText,
    normalizedNumber: decimalToNumber(attributeValue.normalizedNumber),
    normalizedBoolean: attributeValue.normalizedBoolean,
    createdAt: attributeValue.createdAt,
    updatedAt: attributeValue.updatedAt,
    categoryAttribute: serializeCategoryAttribute(attributeValue.categoryAttribute)
  };
}

function serializeServiceRequest(serviceRequest) {
  return {
    id: serviceRequest.id,
    buyerId: serviceRequest.buyerId,
    categoryId: serviceRequest.categoryId,
    requestType: serviceRequest.requestType,
    title: serviceRequest.title,
    description: serviceRequest.description,
    originLocation: serviceRequest.originLocation,
    destinationLocation: serviceRequest.destinationLocation,
    startAt: serviceRequest.startAt,
    endAt: serviceRequest.endAt,
    maxBudget: decimalToNumber(serviceRequest.maxBudget),
    quantity: serviceRequest.quantity ?? 1,
    ...serializePeriods(serviceRequest),
    ...serializeFulfillmentMode(serviceRequest),
    maxQuantity: serviceRequest.maxQuantity ?? null,
    currency: serviceRequest.currency,
    status: serviceRequest.status,
    metadata: serviceRequest.metadata || null,
    openedAt: serviceRequest.openedAt,
    cancelledAt: serviceRequest.cancelledAt,
    closedAt: serviceRequest.closedAt,
    createdAt: serviceRequest.createdAt,
    updatedAt: serviceRequest.updatedAt,
    buyer: serializeBuyerSummary(serviceRequest.buyer),
    category: serializeCategory(serviceRequest.category),
    requestedAttributeValues: serviceRequest.requestedAttributeValues
      ? serviceRequest.requestedAttributeValues.map(serializeJobRequestAttributeValue)
      : undefined
  };
}

const serviceRequestInclude = {
  buyer: {
    select: {
      id: true,
      name: true,
      email: true,
      verificationStatus: true
    }
  },
  category: true,
  requestedAttributeValues: {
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
  serializeServiceRequest,
  serviceRequestInclude
};
