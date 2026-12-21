const prisma = require('../../config/prisma');
const { quantityOf, rethrowCapacityError } = require('../../utils/rental-quantity');
const { assertStockReduction } = require('../availabilities/inventory-capacity');
const { assertListingCategoryPricing } = require('../categories/pricing-unit-guard.service');
const { publicListingWhere, listingReadWhere } = require('../marketplace-config/booking-eligibility.service');
const configService = require('../marketplace-config/marketplace-config.service');
const { ASSET_REVIEW_DECISIONS, ASSET_STATUSES } = require('../../constants/assets');
const { ATTRIBUTE_VALUE_TYPES, CATEGORY_STATUSES } = require('../../constants/marketplace');
const { NOTIFICATION_TYPES } = require('../../constants/notifications');
const { isAdmin } = require('../../utils/authorization');
const { isMissingValue, normalizeText, normalizeBoolean } = require('../../utils/attribute-values');
const { buildAttributeFilterConditions } = require('./listing-attribute-filter.service');
const { normalizeAndValidateNumericAttributeValue } = require('../../utils/category-attribute-rules');
const HttpError = require('../../utils/http-error');
const {
  assertSellerEligible,
  resolveListingSubmissionStatus
} = require('../marketplace-config/marketplace-policy.service');
const notificationService = require('../notifications/notification.service');
const { assetInclude, serializeAsset } = require('./asset.serializer');
const { validateAddress, addressLabel } = require('../regions/region.service');
const { locationData, assertLocationChange } = require('./listing-location');
const {
  trackingMetadata,
  assertTrackingChoice,
  assertTrackingSupply,
  trackingSupplyReadiness,
  trackingMode,
  assertTrackingMetadataInput
} = require('../tracking/tracking-policy');

const SUBMITTABLE_ASSET_STATUSES = new Set([
  ASSET_STATUSES.INVENTORY,
  ASSET_STATUSES.DRAFT,
  ASSET_STATUSES.REJECTED,
  ASSET_STATUSES.INACTIVE
]);

function assertCanManageAsset(auth, asset) {
  if (isAdmin(auth) || asset.ownerId === auth.userId) {
    return;
  }

  throw new HttpError(403, 'Asset access is not allowed');
}

function buildAssetData(payload, currentMetadata = null) {
  const data = locationData(payload);
  if (payload.totalQuantity !== undefined) data.totalQuantity = quantityOf(payload.totalQuantity);
  if (payload.bufferBeforeMinutes !== undefined) data.bufferBeforeMinutes = payload.bufferBeforeMinutes;
  if (payload.bufferAfterMinutes !== undefined) data.bufferAfterMinutes = payload.bufferAfterMinutes;

  if (payload.name !== undefined) data.name = payload.name;
  if (payload.description !== undefined) data.description = payload.description || null;
  if (payload.categoryId !== undefined) data.categoryId = payload.categoryId;
  if (payload.assetType !== undefined) data.assetType = payload.assetType;
  if (payload.baseLocation !== undefined) data.baseLocation = payload.baseLocation;
  if (payload.serviceArea !== undefined) data.serviceArea = payload.serviceArea || null;
  if (payload.capacityValue !== undefined) data.capacityValue = payload.capacityValue;
  if (payload.capacityUnit !== undefined) data.capacityUnit = payload.capacityUnit || null;
  if (payload.metadata !== undefined) data.metadata = payload.metadata;
  if (payload.terms !== undefined) {
    const sourceMetadata = payload.metadata ?? currentMetadata;
    const metadata =
      sourceMetadata && typeof sourceMetadata === 'object' && !Array.isArray(sourceMetadata)
        ? sourceMetadata
        : {};

    data.metadata = {
      ...metadata,
      terms: payload.terms
    };
  }
  // Generic metadata edits must not erase validated address or pricing fields.
  if (data.metadata !== undefined && currentMetadata) {
    data.metadata = {
      ...(data.metadata || {}),
      ...(currentMetadata.address && !payload.address ? { address: currentMetadata.address } : {}),
      ...(currentMetadata.rentalPricing ? { rentalPricing: currentMetadata.rentalPricing } : {})
    };
  }
  if (payload.defaultPriceAmount !== undefined || payload.depositAmount !== undefined) {
    const rentalPricing = { ...(currentMetadata?.rentalPricing || {}) };
    if (payload.defaultPriceAmount !== undefined) rentalPricing.unitPriceAmount = payload.defaultPriceAmount;
    if (payload.depositAmount !== undefined) rentalPricing.depositAmount = payload.depositAmount;
    data.metadata = {
      ...(currentMetadata || {}),
      ...(data.metadata || {}),
      rentalPricing
    };
  }

  if (payload.trackingMode !== undefined || data.metadata !== undefined) {
    data.metadata = trackingMetadata(payload, data.metadata ?? currentMetadata, {
      metadata: currentMetadata
    });
  }
  return data;
}

function normalizeListingAttributeValue(categoryAttribute, value) {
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

async function getActiveCategoryWithAttributes(categoryId, client = prisma) {
  const category = await client.category.findUnique({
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
    throw new HttpError(409, 'Only active categories can be used for assets');
  }

  return category;
}

async function assertPublicationReady(tx, asset) {
  if (!asset) throw new HttpError(404, 'Produk tidak ditemukan.');
  if (!asset.name?.trim()) throw new HttpError(409, 'Lengkapi nama produk sebelum mengirim untuk ditinjau.');
  if (!asset.description?.trim())
    throw new HttpError(409, 'Lengkapi deskripsi layanan sebelum mengirim produk untuk ditinjau.');
  if (!asset.baseLocation?.trim())
    throw new HttpError(409, 'Lengkapi lokasi utama produk sebelum mengirim untuk ditinjau.');
  if (!asset.categoryId) throw new HttpError(409, 'Pilih kategori sebelum mengirim produk untuk ditinjau.');
  const category = await getActiveCategoryWithAttributes(asset.categoryId, tx);
  const values = await tx.listingAttributeValue.findMany({ where: { assetId: asset.id } });
  const activeIds = new Set(category.attributes.map((attribute) => attribute.id));
  validateAndNormalizeAttributeValues(
    category,
    values.filter((value) => activeIds.has(value.categoryAttributeId))
  );
}

function validateAndNormalizeAttributeValues(category, attributeValues = [], existingAttributeValues = []) {
  const categoryAttributesById = new Map(category.attributes.map((attribute) => [attribute.id, attribute]));
  const existingValueIds = new Set(
    existingAttributeValues.map((attributeValue) => attributeValue.categoryAttributeId)
  );
  const submittedValueIds = new Set();
  const normalizedValues = [];

  for (const attributeValue of attributeValues) {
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

    normalizedValues.push(normalizeListingAttributeValue(categoryAttribute, attributeValue.value));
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

async function prepareAttributeValuesForCreate(payload) {
  if (!payload.categoryId) {
    if (payload.attributeValues?.length) {
      throw new HttpError(400, 'categoryId is required when attributeValues are provided');
    }

    return [];
  }

  const category = await getActiveCategoryWithAttributes(payload.categoryId);
  return validateAndNormalizeAttributeValues(category, payload.attributeValues || []);
}

async function prepareAttributeValuesForUpdate(existingAsset, payload) {
  const targetCategoryId = payload.categoryId || existingAsset.categoryId;

  if (!targetCategoryId) {
    if (payload.attributeValues?.length) {
      throw new HttpError(400, 'categoryId is required when attributeValues are provided');
    }

    return {
      categoryChanged: false,
      values: []
    };
  }

  if (!payload.categoryId && !payload.attributeValues) {
    return {
      categoryChanged: false,
      values: []
    };
  }

  const category = await getActiveCategoryWithAttributes(targetCategoryId);
  const categoryChanged = Boolean(payload.categoryId && payload.categoryId !== existingAsset.categoryId);
  const existingAttributeValues = categoryChanged
    ? []
    : await prisma.listingAttributeValue.findMany({
        where: {
          assetId: existingAsset.id
        }
      });

  return {
    categoryChanged,
    values: validateAndNormalizeAttributeValues(
      category,
      payload.attributeValues || [],
      existingAttributeValues
    )
  };
}

async function createAttributeValues(client, assetId, attributeValues) {
  for (const attributeValue of attributeValues) {
    await client.listingAttributeValue.create({
      data: {
        assetId,
        ...attributeValue
      }
    });
  }
}

async function upsertAttributeValues(client, assetId, attributeValues) {
  for (const attributeValue of attributeValues) {
    await client.listingAttributeValue.upsert({
      where: {
        assetId_categoryAttributeId: {
          assetId,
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
        assetId,
        ...attributeValue
      }
    });
  }
}

async function create(auth, user, payload) {
  assertTrackingMetadataInput(payload);
  await assertSellerEligible(user);
  if (payload.purpose === 'INVENTORY' && !payload.categoryId) {
    throw new HttpError(400, 'Internal inventory requires an active category');
  }
  if (payload.address) {
    const address = await validateAddress(payload.address);
    payload = { ...payload, baseLocation: addressLabel(address), metadata: { ...payload.metadata, address } };
  }
  const attributeValues = await prepareAttributeValuesForCreate(payload);

  const asset = await prisma.$transaction(async (tx) => {
    await assertTrackingChoice(tx, { ...payload, metadata: null });
    const createdAsset = await tx.asset.create({
      data: {
        ownerId: auth.userId,
        ...(payload.purpose === 'INVENTORY' ? { status: ASSET_STATUSES.INVENTORY } : {}),
        ...buildAssetData(payload)
      }
    });

    await createAttributeValues(tx, createdAsset.id, attributeValues);

    return tx.asset.findUnique({
      where: {
        id: createdAsset.id
      },
      include: assetInclude
    });
  });

  return serializeAsset(asset, auth);
}

async function list(query, auth) {
  const page = query.page || 1;
  const limit = query.limit || 20;
  const where = {};
  const attributeFilterConditions = await buildAttributeFilterConditions(query);

  if (query.q) {
    const contains = { contains: query.q, mode: 'insensitive' };
    where.OR = [
      { name: contains },
      { baseLocation: contains },
      { serviceArea: contains },
      { category: { is: { name: contains } } },
      ...(isAdmin(auth) ? [{ owner: { is: { OR: [{ name: contains }, { email: contains }] } } }] : [])
    ];
  }

  if (query.assetType) {
    where.assetType = query.assetType;
  }

  if (query.categoryId) {
    where.categoryId = query.categoryId;
  }

  if (isAdmin(auth)) {
    if (query.status) {
      where.status = query.status;
    }
  } else {
    Object.assign(where, publicListingWhere(await configService.ensureConfig()));
  }

  if (attributeFilterConditions.length > 0) {
    where.AND = attributeFilterConditions;
  }

  const [total, assets] = await prisma.$transaction([
    prisma.asset.count({
      where
    }),
    prisma.asset.findMany({
      where,
      orderBy: {
        createdAt: 'desc'
      },
      skip: (page - 1) * limit,
      take: limit,
      include: assetInclude
    })
  ]);

  return {
    items: assets.map((asset) => serializeAsset(asset, auth)),
    meta: {
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit)
    }
  };
}

async function listMine(ownerId, query) {
  const page = query.page || 1;
  const limit = query.limit || 20;
  const attributeFilterConditions = await buildAttributeFilterConditions(query);
  const where = {
    ownerId
  };

  if (query.assetType) {
    where.assetType = query.assetType;
  }

  if (query.categoryId) {
    where.categoryId = query.categoryId;
  }

  if (query.status) {
    where.status = query.status;
  }

  if (attributeFilterConditions.length > 0) {
    where.AND = attributeFilterConditions;
  }

  const [total, assets] = await prisma.$transaction([
    prisma.asset.count({
      where
    }),
    prisma.asset.findMany({
      where,
      orderBy: {
        createdAt: 'desc'
      },
      skip: (page - 1) * limit,
      take: limit,
      include: assetInclude
    })
  ]);

  return {
    items: assets.map((asset) => serializeAsset(asset, { userId: ownerId, roles: [] })),
    meta: {
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit)
    }
  };
}

async function getById(id, auth) {
  const asset = await prisma.asset.findUnique({
    where: {
      id,
      ...listingReadWhere(auth, await configService.ensureConfig())
    },
    include: assetInclude
  });

  if (!asset) {
    throw new HttpError(404, 'Asset not found');
  }

  const canViewPrivate = isAdmin(auth) || asset.ownerId === auth.userId;

  if (asset.status !== ASSET_STATUSES.ACTIVE && !canViewPrivate) {
    throw new HttpError(403, 'Asset access is not allowed');
  }

  const result = serializeAsset(asset, auth);
  if (canViewPrivate && trackingMode(asset) === 'SIMULATED') {
    result.trackingReadiness = await trackingSupplyReadiness(prisma, asset);
  }
  return result;
}

async function update(id, auth, user, payload) {
  assertTrackingMetadataInput(payload);
  const existingAsset = await prisma.asset.findUnique({
    where: {
      id
    }
  });

  if (!existingAsset) {
    throw new HttpError(404, 'Asset not found');
  }

  assertCanManageAsset(auth, existingAsset);

  let marketplaceConfig = null;

  if (!isAdmin(auth)) {
    marketplaceConfig = await assertSellerEligible(user);
  }

  if (existingAsset.status === ASSET_STATUSES.ARCHIVED) {
    throw new HttpError(409, 'Archived asset cannot be updated');
  }

  if (!isAdmin(auth) && existingAsset.status === ASSET_STATUSES.PENDING_APPROVAL) {
    throw new HttpError(409, 'Listing under review cannot be updated');
  }

  const attributeValueUpdate = await prepareAttributeValuesForUpdate(existingAsset, payload);
  if (payload.address) {
    const address = await validateAddress(payload.address);
    payload = {
      ...payload,
      baseLocation: addressLabel(address),
      metadata: { ...existingAsset.metadata, ...payload.metadata, address }
    };
  }
  let updateData = buildAssetData(payload, existingAsset.metadata);

  if (
    !isAdmin(auth) &&
    existingAsset.status === ASSET_STATUSES.ACTIVE &&
    marketplaceConfig.listingApprovalRequired
  ) {
    Object.assign(updateData, {
      status: ASSET_STATUSES.PENDING_APPROVAL,
      submittedAt: new Date(),
      reviewerId: null,
      reviewedAt: null,
      reviewNote: null
    });
  }

  const asset = await prisma
    .$transaction(async (tx) => {
      if (typeof tx.$queryRaw === 'function') {
        const lockedRows =
          await tx.$queryRaw`SELECT id, status, category_id AS "categoryId" FROM assets WHERE id = CAST(${id} AS uuid) FOR UPDATE`;
        const locked = Array.isArray(lockedRows) ? lockedRows[0] : null;
        if (
          locked &&
          (locked.categoryId !== existingAsset.categoryId || locked.status !== existingAsset.status)
        ) {
          throw new HttpError(409, 'Listing berubah. Muat ulang sebelum menyimpan.');
        }
      }
      if (
        payload.trackingMode !== undefined ||
        updateData.metadata !== undefined ||
        payload.locationMode !== undefined ||
        payload.categoryId !== undefined
      ) {
        const current = await tx.asset.findUnique({ where: { id } });
        if (
          !current ||
          current.categoryId !== existingAsset.categoryId ||
          current.status !== existingAsset.status
        )
          throw new HttpError(409, 'Listing berubah. Muat ulang sebelum menyimpan.');
        updateData = { ...updateData, ...buildAssetData(payload, current.metadata) };
        await assertTrackingChoice(tx, {
          ...current,
          ...payload,
          metadata: updateData.metadata ?? current.metadata
        });
      }
      await assertLocationChange(tx, id, payload);
      if (attributeValueUpdate.categoryChanged)
        await assertListingCategoryPricing(tx, existingAsset, payload.categoryId);
      if (payload.totalQuantity !== undefined) {
        await assertStockReduction(tx, existingAsset, payload.totalQuantity);
      }
      const updatedAsset = await tx.asset.update({
        where: {
          id
        },
        data: updateData
      });

      if (attributeValueUpdate.categoryChanged) {
        await tx.listingAttributeValue.deleteMany({
          where: {
            assetId: id
          }
        });
      }

      await upsertAttributeValues(tx, id, attributeValueUpdate.values);

      return tx.asset.findUnique({
        where: {
          id: updatedAsset.id
        },
        include: assetInclude
      });
    })
    .catch(rethrowCapacityError);

  return serializeAsset(asset, auth);
}

async function submit(id, auth, user) {
  const existingAsset = await prisma.asset.findUnique({
    where: {
      id
    }
  });

  if (!existingAsset) {
    throw new HttpError(404, 'Asset not found');
  }

  if (existingAsset.ownerId !== auth.userId) {
    throw new HttpError(403, 'Only the listing owner can submit it for approval');
  }

  if (!SUBMITTABLE_ASSET_STATUSES.has(existingAsset.status)) {
    throw new HttpError(409, 'Listing cannot be submitted from its current status');
  }

  const config = await assertSellerEligible(user);
  const nextStatus = resolveListingSubmissionStatus(config);
  const submittedAt = new Date();

  const asset = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM assets WHERE id = CAST(${id} AS uuid) FOR UPDATE`;
    const current = await tx.asset.findUnique({ where: { id } });
    await assertPublicationReady(tx, current);
    await assertTrackingSupply(tx, current);
    const transition = await tx.asset.updateMany({
      where: {
        id,
        status: existingAsset.status
      },
      data: {
        status: nextStatus,
        submittedAt,
        reviewerId: null,
        reviewedAt: null,
        reviewNote: null
      }
    });

    if (transition.count !== 1) {
      throw new HttpError(409, 'Listing status changed before it could be submitted');
    }

    return tx.asset.findUnique({
      where: {
        id
      },
      include: assetInclude
    });
  });

  return serializeAsset(asset, auth);
}

async function review(id, auth, payload) {
  if (!isAdmin(auth)) {
    throw new HttpError(403, 'Admin role is required to review listings');
  }

  const existingAsset = await prisma.asset.findUnique({
    where: {
      id
    }
  });

  if (!existingAsset) {
    throw new HttpError(404, 'Asset not found');
  }

  if (existingAsset.status !== ASSET_STATUSES.PENDING_APPROVAL) {
    throw new HttpError(409, 'Only pending approval listings can be reviewed');
  }

  const approved = payload.decision === ASSET_REVIEW_DECISIONS.APPROVE;
  const nextStatus = approved ? ASSET_STATUSES.ACTIVE : ASSET_STATUSES.REJECTED;
  const reviewedAt = new Date();

  const asset = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM assets WHERE id = CAST(${id} AS uuid) FOR UPDATE`;
    if (approved) {
      const current = await tx.asset.findUnique({ where: { id } });
      await assertPublicationReady(tx, current);
    }
    const transition = await tx.asset.updateMany({
      where: {
        id,
        status: ASSET_STATUSES.PENDING_APPROVAL
      },
      data: {
        status: nextStatus,
        reviewerId: auth.userId,
        reviewedAt,
        reviewNote: payload.reviewNote || null
      }
    });

    if (transition.count !== 1) {
      throw new HttpError(409, 'Listing has already been reviewed');
    }

    const updatedAsset = await tx.asset.findUnique({
      where: {
        id
      },
      include: assetInclude
    });

    await notificationService.createForUser(tx, {
      userId: existingAsset.ownerId,
      type: approved ? NOTIFICATION_TYPES.LISTING_APPROVED : NOTIFICATION_TYPES.LISTING_REJECTED,
      title: approved ? 'Listing disetujui' : 'Listing ditolak',
      message: approved
        ? `Listing ${existingAsset.name} sudah disetujui dan aktif.`
        : `Listing ${existingAsset.name} ditolak. Periksa catatan review sebelum mengirim ulang.`,
      referenceType: 'ASSET',
      referenceId: existingAsset.id
    });

    return updatedAsset;
  });

  return serializeAsset(asset, auth);
}

async function deactivate(id, auth) {
  const existingAsset = await prisma.asset.findUnique({
    where: {
      id
    }
  });

  if (!existingAsset) {
    throw new HttpError(404, 'Asset not found');
  }

  assertCanManageAsset(auth, existingAsset);

  if (existingAsset.status !== ASSET_STATUSES.ACTIVE) {
    throw new HttpError(409, 'Only active listings can be deactivated');
  }

  const asset = await prisma.$transaction(async (tx) => {
    const transition = await tx.asset.updateMany({
      where: {
        id,
        status: ASSET_STATUSES.ACTIVE
      },
      data: {
        status: ASSET_STATUSES.INACTIVE
      }
    });

    if (transition.count !== 1) {
      throw new HttpError(409, 'Listing status changed before it could be deactivated');
    }

    return tx.asset.findUnique({
      where: {
        id
      },
      include: assetInclude
    });
  });

  return serializeAsset(asset, auth);
}

async function archive(id, auth) {
  const existingAsset = await prisma.asset.findUnique({
    where: {
      id
    }
  });

  if (!existingAsset) {
    throw new HttpError(404, 'Asset not found');
  }

  assertCanManageAsset(auth, existingAsset);

  // Archiving hides the listing without deleting history; unpaid or unfinished orders
  // would be left with an order for a listing that no longer exists. Bookings lock the same
  // asset row, so a booking either lands before the count or sees the archived status.
  const openStatuses = ['PENDING_PAYMENT', 'CONFIRMED'];
  const asset = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "assets" WHERE "id" = CAST(${id} AS uuid) FOR UPDATE`;
    const [openRentals, openOrders, openAuctions] = await Promise.all([
      tx.rentalOrder.count({ where: { assetId: id, status: { in: openStatuses } } }),
      tx.order.count({ where: { assetId: id, status: { in: openStatuses } } }),
      typeof tx.auction?.count === 'function'
        ? tx.auction.count({ where: { assetId: id, status: { in: ['SCHEDULED', 'OPEN'] } } })
        : 0
    ]);
    if (openRentals + openOrders > 0) {
      throw new HttpError(
        409,
        `Listing masih punya ${openRentals + openOrders} pesanan yang berjalan. Selesaikan pesanan tersebut atau nonaktifkan listing agar tidak menerima pesanan baru.`
      );
    }
    if (openAuctions > 0) {
      throw new HttpError(
        409,
        `Listing masih punya ${openAuctions} lelang aktif. Tutup atau batalkan lelang terlebih dahulu sebelum mengarsipkan.`
      );
    }

    return tx.asset.update({
      where: {
        id
      },
      data: {
        status: ASSET_STATUSES.ARCHIVED
      },
      include: assetInclude
    });
  });

  return serializeAsset(asset, auth);
}

module.exports = {
  archive,
  assertCanManageAsset,
  create,
  deactivate,
  getById,
  isAdmin,
  list,
  listMine,
  buildAttributeFilterConditions,
  normalizeListingAttributeValue,
  review,
  submit,
  update
};
