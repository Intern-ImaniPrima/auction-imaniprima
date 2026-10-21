const prisma = require('../../config/prisma');
const { Prisma } = require('@prisma/client');
const { requestPeriodData } = require('../../utils/quantity-periods');
const { AUCTION_STATUSES, AUCTION_TYPES } = require('../../constants/auctions');
const { BID_STATUSES } = require('../../constants/bids');
const { ATTRIBUTE_VALUE_TYPES, CATEGORY_STATUSES } = require('../../constants/marketplace');
const ROLES = require('../../constants/roles');
const {
  PUBLIC_SERVICE_REQUEST_STATUSES,
  SERVICE_REQUEST_STATUSES
} = require('../../constants/service-requests');
const { normalizeAndValidateNumericAttributeValue } = require('../../utils/category-attribute-rules');
const HttpError = require('../../utils/http-error');
const { withAuctionLock } = require('../../utils/transaction-lock');
const { isAdmin } = require('../assets/asset.service');
const {
  assertBuyerEligible,
  assertBuyerRole,
  resolveMarketplaceCurrency
} = require('../marketplace-config/marketplace-policy.service');
const { serializeServiceRequest, serviceRequestInclude } = require('./service-request.serializer');
const { validateAddress, addressLabel } = require('../regions/region.service');
const { bindRequestLocation } = require('./request-location');
const { assertRequestCategory } = require('./service-request-category.service');

const CANCELLABLE_REVERSE_AUCTION_STATUSES = [AUCTION_STATUSES.SCHEDULED, AUCTION_STATUSES.OPEN];

function canViewPublicRequest(auth, serviceRequest) {
  return auth.roles.includes(ROLES.VENDOR) && PUBLIC_SERVICE_REQUEST_STATUSES.includes(serviceRequest.status);
}

function assertCanViewServiceRequest(auth, serviceRequest) {
  if (isAdmin(auth) || serviceRequest.buyerId === auth.userId || canViewPublicRequest(auth, serviceRequest)) {
    return;
  }

  throw new HttpError(403, 'Service request access is not allowed');
}

function assertCanManageServiceRequest(auth, serviceRequest) {
  if (isAdmin(auth) || serviceRequest.buyerId === auth.userId) {
    return;
  }

  throw new HttpError(403, 'Service request management is not allowed');
}

function assertEditableStatus(serviceRequest) {
  if (![SERVICE_REQUEST_STATUSES.DRAFT, SERVICE_REQUEST_STATUSES.OPEN].includes(serviceRequest.status)) {
    throw new HttpError(409, 'Service request cannot be updated from its current status');
  }
}

function assertFutureServiceSchedule(startAt, now = new Date()) {
  if (startAt <= now) {
    throw new HttpError(409, 'Service request schedule must start in the future before opening');
  }
}

function buildServiceRequestData(payload, existing = {}) {
  const data = {};

  if (payload.requestType !== undefined) data.requestType = payload.requestType;
  if (payload.categoryId !== undefined) data.categoryId = payload.categoryId;
  if (payload.title !== undefined) data.title = payload.title;
  if (payload.quantity !== undefined) data.quantity = payload.quantity;
  if (payload.fulfillmentMode !== undefined) data.fulfillmentMode = payload.fulfillmentMode;
  if (payload.maxQuantity !== undefined) data.maxQuantity = payload.maxQuantity;
  if (payload.description !== undefined) data.description = payload.description || null;
  if (payload.originLocation !== undefined) data.originLocation = payload.originLocation || null;
  if (payload.destinationLocation !== undefined)
    data.destinationLocation = payload.destinationLocation || null;
  if (payload.startAt !== undefined) data.startAt = payload.startAt;
  if (payload.endAt !== undefined) data.endAt = payload.endAt;
  if (payload.maxBudget !== undefined) data.maxBudget = payload.maxBudget;
  if (payload.currency !== undefined) data.currency = payload.currency;
  if (payload.metadata !== undefined) data.metadata = payload.metadata;

  const periodData = requestPeriodData(payload, existing);
  if (periodData.quantityPeriods === null) periodData.quantityPeriods = Prisma.DbNull;
  return { ...data, ...periodData };
}

async function updateServiceRequestIfUnchanged(client, serviceRequest, data, conflictMessage) {
  const updateResult = await client.serviceRequest.updateMany({
    where: {
      id: serviceRequest.id,
      status: serviceRequest.status,
      updatedAt: serviceRequest.updatedAt
    },
    data
  });

  if (updateResult.count !== 1) {
    throw new HttpError(409, conflictMessage);
  }
}

function isMissingValue(value) {
  return value === undefined || value === null || (typeof value === 'string' && value.trim() === '');
}

function normalizeText(value) {
  if (value === null || value === undefined) {
    return null;
  }

  if (typeof value === 'string') {
    return value.trim().slice(0, 500);
  }

  return JSON.stringify(value).slice(0, 500);
}

function normalizeBoolean(value) {
  if (typeof value === 'boolean') {
    return value;
  }

  if (value === 'true') {
    return true;
  }

  if (value === 'false') {
    return false;
  }

  throw new HttpError(400, 'Boolean attribute value must be true or false');
}

function normalizeJobRequestAttributeValue(categoryAttribute, value) {
  const valueType = categoryAttribute.attributeType.valueType;
  const data = {
    categoryAttributeId: categoryAttribute.id,
    value,
    normalizedText: null,
    normalizedNumber: null,
    normalizedBoolean: null
  };

  if (valueType === ATTRIBUTE_VALUE_TYPES.NUMBER) {
    data.normalizedNumber = normalizeAndValidateNumericAttributeValue(categoryAttribute, value);
    return data;
  }

  if (valueType === ATTRIBUTE_VALUE_TYPES.BOOLEAN) {
    data.normalizedBoolean = normalizeBoolean(value);
    return data;
  }

  if (valueType === ATTRIBUTE_VALUE_TYPES.SINGLE_SELECT) {
    const options = categoryAttribute.options?.values;

    if (Array.isArray(options) && !options.includes(value)) {
      throw new HttpError(
        400,
        `Attribute value for "${categoryAttribute.label}" is not one of the allowed options`
      );
    }

    data.normalizedText = normalizeText(value);
    return data;
  }

  data.normalizedText = normalizeText(value);
  return data;
}

async function getActiveCategoryWithAttributes(categoryId) {
  const category = await prisma.category.findUnique({
    where: {
      id: categoryId
    },
    include: {
      attributes: {
        where: {
          isActive: true
        },
        include: {
          attributeType: true
        },
        orderBy: {
          sortOrder: 'asc'
        }
      }
    }
  });

  if (!category) {
    throw new HttpError(404, 'Category not found');
  }

  if (category.status !== CATEGORY_STATUSES.ACTIVE) {
    throw new HttpError(409, 'Kategori kebutuhan tidak aktif. Pilih kategori layanan yang aktif.');
  }

  return category;
}

function validateAndNormalizeRequestedAttributeValues(
  category,
  requestedAttributeValues = [],
  existingAttributeValues = []
) {
  const categoryAttributesById = new Map(category.attributes.map((attribute) => [attribute.id, attribute]));
  const existingValueIds = new Set(
    existingAttributeValues.map((attributeValue) => attributeValue.categoryAttributeId)
  );
  const submittedValueIds = new Set();
  const normalizedValues = [];

  for (const attributeValue of requestedAttributeValues) {
    if (submittedValueIds.has(attributeValue.categoryAttributeId)) {
      throw new HttpError(400, 'Duplicate category attribute value is not allowed');
    }

    submittedValueIds.add(attributeValue.categoryAttributeId);

    const categoryAttribute = categoryAttributesById.get(attributeValue.categoryAttributeId);

    if (!categoryAttribute) {
      throw new HttpError(400, 'Category attribute does not belong to the selected category');
    }

    if (isMissingValue(attributeValue.value)) {
      throw new HttpError(400, `Attribute "${categoryAttribute.label}" is required`);
    }

    normalizedValues.push(normalizeJobRequestAttributeValue(categoryAttribute, attributeValue.value));
  }

  const availableValueIds = new Set([...existingValueIds, ...submittedValueIds]);
  const missingRequiredAttribute = category.attributes.find(
    (attribute) => attribute.isRequired && !availableValueIds.has(attribute.id)
  );

  if (missingRequiredAttribute) {
    throw new HttpError(400, `Required attribute "${missingRequiredAttribute.label}" is missing`);
  }

  return normalizedValues;
}

async function prepareRequestedAttributeValuesForCreate(payload) {
  if (!payload.categoryId) {
    if (payload.requestedAttributeValues?.length) {
      throw new HttpError(400, 'categoryId is required when requestedAttributeValues are provided');
    }

    return [];
  }

  const category = await getActiveCategoryWithAttributes(payload.categoryId);
  return validateAndNormalizeRequestedAttributeValues(
    category,
    bindRequestLocation(
      category,
      payload.requestedAttributeValues || [],
      payload.address ? payload.metadata?.address : null
    )
  );
}

async function prepareRequestedAttributeValuesForUpdate(existingServiceRequest, payload) {
  const categoryProvided = Object.prototype.hasOwnProperty.call(payload, 'categoryId');
  const valuesProvided =
    Object.prototype.hasOwnProperty.call(payload, 'requestedAttributeValues') || Boolean(payload.address);

  if (!categoryProvided && !valuesProvided) {
    return {
      categoryChanged: false,
      values: []
    };
  }

  const targetCategoryId = categoryProvided ? payload.categoryId : existingServiceRequest.categoryId;
  const categoryChanged = categoryProvided && targetCategoryId !== existingServiceRequest.categoryId;

  if (!targetCategoryId) {
    if (payload.requestedAttributeValues?.length) {
      throw new HttpError(400, 'categoryId is required when requestedAttributeValues are provided');
    }

    return {
      categoryChanged,
      values: []
    };
  }

  if (!categoryChanged && !valuesProvided) {
    return {
      categoryChanged: false,
      values: []
    };
  }

  const category = await getActiveCategoryWithAttributes(targetCategoryId);
  const existingAttributeValues = categoryChanged
    ? []
    : await prisma.jobRequestAttributeValue.findMany({
        where: {
          serviceRequestId: existingServiceRequest.id
        }
      });

  return {
    categoryChanged,
    values: validateAndNormalizeRequestedAttributeValues(
      category,
      bindRequestLocation(
        category,
        payload.requestedAttributeValues || [],
        payload.address ? payload.metadata?.address : null
      ),
      existingAttributeValues
    )
  };
}

async function createRequestedAttributeValues(client, serviceRequestId, requestedAttributeValues) {
  for (const attributeValue of requestedAttributeValues) {
    await client.jobRequestAttributeValue.create({
      data: {
        serviceRequestId,
        ...attributeValue
      }
    });
  }
}

async function upsertRequestedAttributeValues(client, serviceRequestId, requestedAttributeValues) {
  for (const attributeValue of requestedAttributeValues) {
    await client.jobRequestAttributeValue.upsert({
      where: {
        serviceRequestId_categoryAttributeId: {
          serviceRequestId,
          categoryAttributeId: attributeValue.categoryAttributeId
        }
      },
      update: {
        value: attributeValue.value,
        normalizedText: attributeValue.normalizedText,
        normalizedNumber: attributeValue.normalizedNumber,
        normalizedBoolean: attributeValue.normalizedBoolean
      },
      create: {
        serviceRequestId,
        ...attributeValue
      }
    });
  }
}

async function create(auth, user, payload) {
  assertBuyerRole(user);
  if (payload.address) {
    const address = await validateAddress(payload.address);
    payload = {
      ...payload,
      originLocation: addressLabel(address),
      metadata: { ...payload.metadata, address }
    };
  }

  const status = payload.status || SERVICE_REQUEST_STATUSES.DRAFT;
  const openedAt = status === SERVICE_REQUEST_STATUSES.OPEN ? new Date() : null;
  let marketplaceConfig = null;

  if (status === SERVICE_REQUEST_STATUSES.OPEN) {
    assertFutureServiceSchedule(payload.startAt);
    marketplaceConfig = await assertBuyerEligible(user, payload.maxBudget, payload.currency);
  }

  const currency = await resolveMarketplaceCurrency(payload.currency, marketplaceConfig);
  const requestedAttributeValues = await prepareRequestedAttributeValuesForCreate(payload);

  if (requestedAttributeValues.length === 0 && status !== SERVICE_REQUEST_STATUSES.OPEN) {
    const serviceRequest = await prisma.serviceRequest.create({
      data: {
        buyerId: auth.userId,
        ...buildServiceRequestData(payload),
        currency,
        status,
        openedAt
      },
      include: serviceRequestInclude
    });

    return serializeServiceRequest(serviceRequest);
  }

  const serviceRequest = await prisma.$transaction(async (tx) => {
    if (status === SERVICE_REQUEST_STATUSES.OPEN) await assertRequestCategory(tx, payload.categoryId);
    const createdServiceRequest = await tx.serviceRequest.create({
      data: {
        buyerId: auth.userId,
        ...buildServiceRequestData(payload),
        currency,
        status,
        openedAt
      }
    });

    await createRequestedAttributeValues(tx, createdServiceRequest.id, requestedAttributeValues);

    return tx.serviceRequest.findUnique({
      where: {
        id: createdServiceRequest.id
      },
      include: serviceRequestInclude
    });
  });

  return serializeServiceRequest(serviceRequest);
}

async function list(query, auth) {
  const page = query.page || 1;
  const limit = query.limit || 20;
  const where = {};

  if (query.requestType) {
    where.requestType = query.requestType;
  }

  if (query.categoryId) {
    where.categoryId = query.categoryId;
  }

  if (isAdmin(auth)) {
    if (query.status) {
      where.status = query.status;
    }
  } else if (query.status && PUBLIC_SERVICE_REQUEST_STATUSES.includes(query.status)) {
    where.status = query.status;
  } else {
    where.status = {
      in: PUBLIC_SERVICE_REQUEST_STATUSES
    };
  }

  const [total, serviceRequests] = await prisma.$transaction([
    prisma.serviceRequest.count({
      where
    }),
    prisma.serviceRequest.findMany({
      where,
      orderBy: {
        createdAt: 'desc'
      },
      skip: (page - 1) * limit,
      take: limit,
      include: serviceRequestInclude
    })
  ]);

  return {
    items: serviceRequests.map(serializeServiceRequest),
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
  const where = {
    buyerId: auth.userId
  };

  if (query.status) {
    where.status = query.status;
  }

  if (query.requestType) {
    where.requestType = query.requestType;
  }

  if (query.categoryId) {
    where.categoryId = query.categoryId;
  }

  const [total, serviceRequests] = await prisma.$transaction([
    prisma.serviceRequest.count({
      where
    }),
    prisma.serviceRequest.findMany({
      where,
      orderBy: {
        createdAt: 'desc'
      },
      skip: (page - 1) * limit,
      take: limit,
      include: serviceRequestInclude
    })
  ]);

  return {
    items: serviceRequests.map(serializeServiceRequest),
    meta: {
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit)
    }
  };
}

async function getById(id, auth) {
  const serviceRequest = await prisma.serviceRequest.findUnique({
    where: {
      id
    },
    include: serviceRequestInclude
  });

  if (!serviceRequest) {
    throw new HttpError(404, 'Service request not found');
  }

  assertCanViewServiceRequest(auth, serviceRequest);

  return serializeServiceRequest(serviceRequest);
}

async function update(id, auth, user, payload) {
  const existingServiceRequest = await prisma.serviceRequest.findUnique({
    where: {
      id
    },
    include: serviceRequestInclude
  });

  if (!existingServiceRequest) {
    throw new HttpError(404, 'Service request not found');
  }

  assertCanManageServiceRequest(auth, existingServiceRequest);
  assertEditableStatus(existingServiceRequest);
  if (payload.metadata !== undefined && existingServiceRequest.metadata?.address) {
    payload = {
      ...payload,
      metadata: { ...payload.metadata, address: existingServiceRequest.metadata.address }
    };
  }
  if (payload.address) {
    const address = await validateAddress(payload.address);
    payload = {
      ...payload,
      originLocation: addressLabel(address),
      metadata: { ...existingServiceRequest.metadata, ...payload.metadata, address }
    };
  }

  const nextStartAt = payload.startAt || existingServiceRequest.startAt;
  const nextQuantity = payload.quantity ?? existingServiceRequest.quantity ?? 1;
  const nextMaxQuantity =
    payload.maxQuantity === undefined ? existingServiceRequest.maxQuantity : payload.maxQuantity;
  if (nextMaxQuantity != null && nextMaxQuantity < nextQuantity) {
    throw new HttpError(400, 'Jumlah maksimum tidak boleh kurang dari jumlah minimum.');
  }
  const nextEndAt = payload.endAt || existingServiceRequest.endAt;
  const nextMaxBudget =
    payload.maxBudget !== undefined ? payload.maxBudget : existingServiceRequest.maxBudget;
  const nextCurrency = payload.currency || existingServiceRequest.currency;

  if (nextEndAt <= nextStartAt) {
    throw new HttpError(400, 'End time must be after start time');
  }

  if (existingServiceRequest.status === SERVICE_REQUEST_STATUSES.OPEN) {
    assertFutureServiceSchedule(nextStartAt);
  }

  let marketplaceConfig = null;

  if (!isAdmin(auth) && existingServiceRequest.status === SERVICE_REQUEST_STATUSES.OPEN) {
    marketplaceConfig = await assertBuyerEligible(user, nextMaxBudget, nextCurrency);
  }

  if (
    existingServiceRequest.status === SERVICE_REQUEST_STATUSES.OPEN ||
    payload.maxBudget !== undefined ||
    payload.currency !== undefined
  ) {
    await resolveMarketplaceCurrency(nextCurrency, marketplaceConfig);
  }

  const attributeValueUpdate = await prepareRequestedAttributeValuesForUpdate(
    existingServiceRequest,
    payload
  );

  const serviceRequest = await prisma.$transaction(async (tx) => {
    if (existingServiceRequest.status === SERVICE_REQUEST_STATUSES.OPEN) {
      const categoryId =
        payload.categoryId !== undefined ? payload.categoryId : existingServiceRequest.categoryId;
      await assertRequestCategory(tx, categoryId);
    }
    await updateServiceRequestIfUnchanged(
      tx,
      existingServiceRequest,
      {
        ...buildServiceRequestData(payload, existingServiceRequest),
        updatedAt: new Date()
      },
      'Service request changed while being updated. Please retry'
    );

    if (attributeValueUpdate.categoryChanged) {
      await tx.jobRequestAttributeValue.deleteMany({
        where: {
          serviceRequestId: id
        }
      });
    }

    await upsertRequestedAttributeValues(tx, id, attributeValueUpdate.values);

    return tx.serviceRequest.findUnique({
      where: {
        id
      },
      include: serviceRequestInclude
    });
  });

  return serializeServiceRequest(serviceRequest);
}

async function open(id, auth, user) {
  const existingServiceRequest = await prisma.serviceRequest.findUnique({
    where: {
      id
    },
    include: serviceRequestInclude
  });

  if (!existingServiceRequest) {
    throw new HttpError(404, 'Service request not found');
  }

  assertCanManageServiceRequest(auth, existingServiceRequest);

  if (existingServiceRequest.status !== SERVICE_REQUEST_STATUSES.DRAFT) {
    throw new HttpError(409, 'Only draft service requests can be opened');
  }

  assertFutureServiceSchedule(existingServiceRequest.startAt);

  if (!isAdmin(auth)) {
    await assertBuyerEligible(user, existingServiceRequest.maxBudget, existingServiceRequest.currency);
  }

  const serviceRequest = await prisma.$transaction(async (tx) => {
    await assertRequestCategory(tx, existingServiceRequest.categoryId);
    await updateServiceRequestIfUnchanged(
      tx,
      existingServiceRequest,
      {
        status: SERVICE_REQUEST_STATUSES.OPEN,
        openedAt: new Date()
      },
      'Service request changed while being opened. Please retry'
    );

    return tx.serviceRequest.findUnique({
      where: {
        id
      },
      include: serviceRequestInclude
    });
  });

  return serializeServiceRequest(serviceRequest);
}

async function findCancellableReverseAuction(serviceRequestId, client = prisma) {
  return client.auction.findFirst({
    where: {
      serviceRequestId,
      auctionType: AUCTION_TYPES.REVERSE,
      status: {
        in: CANCELLABLE_REVERSE_AUCTION_STATUSES
      }
    },
    select: {
      id: true
    }
  });
}

async function cancelActiveReverseAuctionRequest(existingServiceRequest, auth, auctionId) {
  return withAuctionLock(prisma, auctionId, async (tx) => {
    const lockedServiceRequest = await tx.serviceRequest.findUnique({
      where: {
        id: existingServiceRequest.id
      },
      include: serviceRequestInclude
    });

    if (!lockedServiceRequest) {
      throw new HttpError(404, 'Service request not found');
    }

    assertCanManageServiceRequest(auth, lockedServiceRequest);

    if (lockedServiceRequest.status !== SERVICE_REQUEST_STATUSES.ON_AUCTION) {
      throw new HttpError(409, 'Service request cannot be cancelled from its current status');
    }

    const activeAuction = await findCancellableReverseAuction(lockedServiceRequest.id, tx);

    if (!activeAuction || activeAuction.id !== auctionId) {
      throw new HttpError(409, 'Active reverse auction is no longer available for cancellation');
    }

    const cancelledAt = new Date();

    await updateServiceRequestIfUnchanged(
      tx,
      lockedServiceRequest,
      {
        status: SERVICE_REQUEST_STATUSES.CANCELLED,
        cancelledAt
      },
      'Service request changed while being cancelled. Please retry'
    );

    const auctionUpdate = await tx.auction.updateMany({
      where: {
        id: activeAuction.id,
        serviceRequestId: lockedServiceRequest.id,
        auctionType: AUCTION_TYPES.REVERSE,
        status: {
          in: CANCELLABLE_REVERSE_AUCTION_STATUSES
        }
      },
      data: {
        status: AUCTION_STATUSES.CANCELLED,
        cancelledAt
      }
    });

    if (auctionUpdate.count !== 1) {
      throw new HttpError(409, 'Active reverse auction is no longer available for cancellation');
    }

    await tx.bid.updateMany({
      where: {
        auctionId: activeAuction.id,
        status: BID_STATUSES.ACTIVE
      },
      data: {
        status: BID_STATUSES.REJECTED
      }
    });

    return tx.serviceRequest.findUnique({
      where: {
        id: lockedServiceRequest.id
      },
      include: serviceRequestInclude
    });
  });
}

async function cancel(id, auth) {
  const existingServiceRequest = await prisma.serviceRequest.findUnique({
    where: {
      id
    },
    include: serviceRequestInclude
  });

  if (!existingServiceRequest) {
    throw new HttpError(404, 'Service request not found');
  }

  assertCanManageServiceRequest(auth, existingServiceRequest);

  if (
    ![
      SERVICE_REQUEST_STATUSES.DRAFT,
      SERVICE_REQUEST_STATUSES.OPEN,
      SERVICE_REQUEST_STATUSES.ON_AUCTION
    ].includes(existingServiceRequest.status)
  ) {
    throw new HttpError(409, 'Service request cannot be cancelled from its current status');
  }

  if (existingServiceRequest.status === SERVICE_REQUEST_STATUSES.ON_AUCTION) {
    const activeAuction = await findCancellableReverseAuction(existingServiceRequest.id);

    if (!activeAuction) {
      throw new HttpError(409, 'Active reverse auction is no longer available for cancellation');
    }

    const cancelledServiceRequest = await cancelActiveReverseAuctionRequest(
      existingServiceRequest,
      auth,
      activeAuction.id
    );

    return serializeServiceRequest(cancelledServiceRequest);
  }

  const serviceRequest = await prisma.$transaction(async (tx) => {
    await updateServiceRequestIfUnchanged(
      tx,
      existingServiceRequest,
      {
        status: SERVICE_REQUEST_STATUSES.CANCELLED,
        cancelledAt: new Date()
      },
      'Service request changed while being cancelled. Please retry'
    );

    return tx.serviceRequest.findUnique({
      where: {
        id
      },
      include: serviceRequestInclude
    });
  });

  return serializeServiceRequest(serviceRequest);
}

module.exports = {
  cancel,
  create,
  getById,
  list,
  listMine,
  open,
  update
};
