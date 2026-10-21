const { toPublicUploadPath } = require('../../utils/file-storage');
const { serializeBuffer } = require('../availabilities/booking-buffer');

function decimalToNumber(value) {
  if (value === null || value === undefined) {
    return null;
  }

  return Number(value);
}

function serializeAssetMedia(media) {
  return {
    id: media.id,
    assetId: media.assetId,
    url: toPublicUploadPath(media.storageUrl),
    thumbnailUrl: media.thumbnailStorageUrl ? toPublicUploadPath(media.thumbnailStorageUrl) : null,
    originalName: media.originalName,
    sourceMimeType: media.sourceMimeType || null,
    sourceSizeBytes: media.sourceSizeBytes ?? null,
    mimeType: media.mimeType,
    sizeBytes: media.sizeBytes,
    width: media.width ?? null,
    height: media.height ?? null,
    thumbnailSizeBytes: media.thumbnailSizeBytes ?? null,
    sortOrder: media.sortOrder,
    createdAt: media.createdAt
  };
}

function serializeOwner(owner) {
  if (!owner) {
    return null;
  }

  return {
    id: owner.id,
    name: owner.name,
    email: owner.email,
    verificationStatus: owner.verificationStatus,
    status: owner.status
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

function serializeListingAttributeValue(attributeValue) {
  return {
    id: attributeValue.id,
    assetId: attributeValue.assetId,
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

function serializeAsset(asset) {
  const terms = Array.isArray(asset.metadata?.terms)
    ? asset.metadata.terms.filter((term) => typeof term === 'string')
    : [];

  return {
    id: asset.id,
    ownerId: asset.ownerId,
    categoryId: asset.categoryId,
    name: asset.name,
    description: asset.description,
    assetType: asset.assetType,
    status: asset.status,
    baseLocation: asset.baseLocation,
    defaultPriceAmount: decimalToNumber(asset.metadata?.rentalPricing?.unitPriceAmount),
    serviceArea: asset.serviceArea,
    capacityValue: decimalToNumber(asset.capacityValue),
    capacityUnit: asset.capacityUnit,
    totalQuantity: asset.totalQuantity ?? 1,
    sharedInventory: Boolean(asset.inventoryPoolId),
    ...serializeBuffer(asset),
    metadata: asset.metadata || null,
    terms,
    submittedAt: asset.submittedAt,
    reviewerId: asset.reviewerId,
    reviewedAt: asset.reviewedAt,
    reviewNote: asset.reviewNote,
    createdAt: asset.createdAt,
    updatedAt: asset.updatedAt,
    owner: serializeOwner(asset.owner),
    reviewer: serializeOwner(asset.reviewer),
    category: serializeCategory(asset.category),
    media: asset.media ? asset.media.map(serializeAssetMedia) : undefined,
    attributeValues: asset.attributeValues
      ? asset.attributeValues.map(serializeListingAttributeValue)
      : undefined
  };
}

const assetInclude = {
  owner: {
    select: {
      id: true,
      name: true,
      email: true,
      verificationStatus: true,
      status: true
    }
  },
  reviewer: {
    select: {
      id: true,
      name: true,
      email: true,
      verificationStatus: true,
      status: true
    }
  },
  category: true,
  media: {
    orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }]
  },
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
  assetInclude,
  serializeAsset,
  serializeAssetMedia,
  serializeListingAttributeValue
};
