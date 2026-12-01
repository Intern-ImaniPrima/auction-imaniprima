const { toPublicUploadPath } = require('../../utils/file-storage');
const { createListingMediaPreviewToken } = require('../../utils/listing-media-preview-token');
const { serializeBuffer } = require('../availabilities/booking-buffer');
const { canViewPrivateData } = require('../../utils/authorization');
const { serializeMarketplaceContact } = require('../../utils/marketplace-contact');
const { serializeListingLocation } = require('./listing-location');
const { trackingMode } = require('../tracking/tracking-policy');

function decimalToNumber(value) {
  if (value === null || value === undefined) {
    return null;
  }

  return Number(value);
}

function appendPreviewToken(publicPath, { privatePreview, assetId, storageUrl }) {
  if (!publicPath || !privatePreview || !assetId || !storageUrl) {
    return publicPath;
  }
  const token = createListingMediaPreviewToken({ assetId, storageUrl });
  if (!token) {
    return publicPath;
  }
  const separator = publicPath.includes('?') ? '&' : '?';
  return `${publicPath}${separator}preview=${token}`;
}

function serializeAssetMedia(media, options = {}) {
  const privatePreview = Boolean(options?.privatePreview);
  const assetId = options?.assetId || media.assetId;
  return {
    id: media.id,
    assetId: media.assetId,
    url: appendPreviewToken(toPublicUploadPath(media.storageUrl), {
      privatePreview,
      assetId,
      storageUrl: media.storageUrl
    }),
    thumbnailUrl: media.thumbnailStorageUrl
      ? appendPreviewToken(toPublicUploadPath(media.thumbnailStorageUrl), {
          privatePreview,
          assetId,
          storageUrl: media.thumbnailStorageUrl
        })
      : null,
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
    trackingEnabled: Boolean(category.trackingEnabled),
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

function serializeAsset(asset, auth) {
  const privateView = canViewPrivateData(auth, asset.ownerId);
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
    ...serializeListingLocation(asset, privateView),
    trackingMode: trackingMode(asset),
    defaultPriceAmount: decimalToNumber(asset.metadata?.rentalPricing?.unitPriceAmount),
    depositAmount: decimalToNumber(asset.metadata?.rentalPricing?.depositAmount) ?? 0,
    serviceArea: asset.serviceArea,
    capacityValue: decimalToNumber(asset.capacityValue),
    capacityUnit: asset.capacityUnit,
    totalQuantity: asset.totalQuantity ?? 1,
    sharedInventory: Boolean(asset.inventoryPoolId),
    ...serializeBuffer(asset),
    metadata: asset.metadata || null,
    terms,
    submittedAt: asset.submittedAt,
    reviewerId: privateView ? asset.reviewerId : null,
    reviewedAt: privateView ? asset.reviewedAt : null,
    reviewNote: privateView ? asset.reviewNote : null,
    createdAt: asset.createdAt,
    updatedAt: asset.updatedAt,
    owner: serializeMarketplaceContact(asset.owner, auth, { includeStatus: true }),
    reviewer: privateView ? serializeMarketplaceContact(asset.reviewer, auth, { includeStatus: true }) : null,
    category: serializeCategory(asset.category),
    media: asset.media
      ? asset.media.map((item) =>
          serializeAssetMedia(item, {
            privatePreview:
              privateView &&
              (asset.status !== 'ACTIVE' ||
                (asset.category && asset.category.status !== 'ACTIVE') ||
                (asset.owner &&
                  (asset.owner.status !== 'ACTIVE' || asset.owner.verificationStatus !== 'VERIFIED'))),
            assetId: asset.id
          })
        )
      : undefined,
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
