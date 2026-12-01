const { Prisma } = require('@prisma/client');
const prisma = require('../../config/prisma');
const { CATEGORY_STATUSES } = require('../../constants/marketplace');
const { isAdmin } = require('../../utils/authorization');
const { assertCategoryAttributeConfiguration } = require('../../utils/category-attribute-rules');
const HttpError = require('../../utils/http-error');
const auditLogService = require('../audit-logs/audit-log.service');
const { updateCategoryWithPricingGuard } = require('./pricing-unit-guard.service');
const {
  categoryAttributeInclude,
  categoryInclude,
  serializeCategory,
  serializeCategoryAttribute
} = require('./category.serializer');

function categoryDetailsInclude(auth) {
  const admin = isAdmin(auth);

  return categoryInclude({
    includeInactiveAttributes: admin,
    includeUsage: admin
  });
}

function slugify(value) {
  const slug = value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

  return slug || 'category';
}

async function assertSlugAvailable(slug, ignoredCategoryId = null) {
  const existingCategory = await prisma.category.findUnique({
    where: {
      slug
    }
  });

  if (existingCategory && existingCategory.id !== ignoredCategoryId) {
    throw new HttpError(409, 'Category slug already exists');
  }
}

async function findCategoryOrThrow(categoryId, include = undefined) {
  const category = await prisma.category.findUnique({
    where: {
      id: categoryId
    },
    include
  });

  if (!category) {
    throw new HttpError(404, 'Category not found');
  }

  return category;
}

function buildCategoryData(payload) {
  const data = {};

  if (payload.name !== undefined) data.name = payload.name;
  if (payload.slug !== undefined) data.slug = payload.slug;
  if (payload.description !== undefined) data.description = payload.description || null;
  if (payload.durationUnit !== undefined) data.durationUnit = payload.durationUnit;
  if (payload.trackingEnabled !== undefined) data.trackingEnabled = payload.trackingEnabled;
  if (payload.status !== undefined) data.status = payload.status;

  return data;
}

async function create(auth, payload) {
  const slug = payload.slug || slugify(payload.name);

  await assertSlugAvailable(slug);

  const category = await prisma.category.create({
    data: {
      ...buildCategoryData(payload),
      slug
    },
    include: categoryDetailsInclude(auth)
  });

  await auditLogService.createSafely({
    actorId: auth.userId,
    actorRole: auth.roles[0],
    action: 'CATEGORY_CREATED',
    entityType: 'Category',
    entityId: category.id,
    metadata: {
      category: serializeCategory(category)
    }
  });

  return serializeCategory(category);
}

async function list(query, auth) {
  const page = query.page || 1;
  const limit = query.limit || 20;
  const where = {};
  const include = query.includeAttributes ? categoryDetailsInclude(auth) : undefined;

  if (isAdmin(auth)) {
    if (query.status) {
      where.status = query.status;
    }
  } else {
    where.status = CATEGORY_STATUSES.ACTIVE;
  }

  const [total, categories] = await prisma.$transaction([
    prisma.category.count({
      where
    }),
    prisma.category.findMany({
      where,
      orderBy: {
        createdAt: 'desc'
      },
      skip: (page - 1) * limit,
      take: limit,
      include
    })
  ]);

  return {
    items: categories.map(serializeCategory),
    meta: {
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit)
    }
  };
}

async function getById(categoryId, auth) {
  const category = await findCategoryOrThrow(categoryId, categoryDetailsInclude(auth));

  if (category.status !== CATEGORY_STATUSES.ACTIVE && !isAdmin(auth)) {
    throw new HttpError(403, 'Category access is not allowed');
  }

  return serializeCategory(category);
}

async function update(categoryId, auth, payload) {
  const existingCategory = await findCategoryOrThrow(categoryId, categoryDetailsInclude(auth));
  const data = buildCategoryData(payload);

  if (payload.slug !== undefined) {
    await assertSlugAvailable(payload.slug, categoryId);
  }

  if (payload.name !== undefined && payload.slug === undefined) {
    data.slug = existingCategory.slug;
  }

  const category =
    payload.durationUnit !== undefined
      ? await prisma.$transaction((tx) =>
          updateCategoryWithPricingGuard(tx, categoryId, data, categoryDetailsInclude(auth))
        )
      : await prisma.category.update({
          where: { id: categoryId },
          data,
          include: categoryDetailsInclude(auth)
        });

  await auditLogService.createSafely({
    actorId: auth.userId,
    actorRole: auth.roles[0],
    action: 'CATEGORY_UPDATED',
    entityType: 'Category',
    entityId: category.id,
    metadata: {
      before: serializeCategory(existingCategory),
      after: serializeCategory(category),
      changedFields: Object.keys(data)
    }
  });

  return serializeCategory(category);
}

async function archive(categoryId, auth) {
  const existingCategory = await findCategoryOrThrow(categoryId, categoryDetailsInclude(auth));

  if (existingCategory.status === CATEGORY_STATUSES.ARCHIVED) {
    return serializeCategory(existingCategory);
  }

  const category = await prisma.category.update({
    where: {
      id: categoryId
    },
    data: {
      status: CATEGORY_STATUSES.ARCHIVED
    },
    include: categoryDetailsInclude(auth)
  });

  await auditLogService.createSafely({
    actorId: auth.userId,
    actorRole: auth.roles[0],
    action: 'CATEGORY_ARCHIVED',
    entityType: 'Category',
    entityId: category.id,
    metadata: {
      before: serializeCategory(existingCategory),
      after: serializeCategory(category)
    }
  });

  return serializeCategory(category);
}

async function listAttributes(categoryId, auth) {
  const category = await findCategoryOrThrow(categoryId);

  if (category.status !== CATEGORY_STATUSES.ACTIVE && !isAdmin(auth)) {
    throw new HttpError(403, 'Category access is not allowed');
  }

  const attributes = await prisma.categoryAttribute.findMany({
    where: {
      categoryId,
      ...(!isAdmin(auth)
        ? {
            isActive: true
          }
        : {})
    },
    orderBy: {
      sortOrder: 'asc'
    },
    include: categoryAttributeInclude({ includeUsage: isAdmin(auth) })
  });

  return attributes.map(serializeCategoryAttribute);
}

async function getNextSortOrder(categoryId) {
  const aggregate = await prisma.categoryAttribute.aggregate({
    where: {
      categoryId
    },
    _max: {
      sortOrder: true
    }
  });

  return (aggregate._max.sortOrder ?? -1) + 1;
}

async function createAttribute(categoryId, auth, payload) {
  const category = await findCategoryOrThrow(categoryId);

  if (category.status === CATEGORY_STATUSES.ARCHIVED) {
    throw new HttpError(409, 'Archived category cannot receive new attributes');
  }

  const attributeType = await prisma.attributeType.findUnique({
    where: {
      id: payload.attributeTypeId
    }
  });

  if (!attributeType || !attributeType.isActive) {
    throw new HttpError(404, 'Active attribute type not found');
  }

  assertCategoryAttributeConfiguration(attributeType, payload.options, payload.validation);

  const existingLabel = await prisma.categoryAttribute.findFirst({
    where: {
      categoryId,
      label: payload.label
    }
  });

  if (existingLabel) {
    throw new HttpError(409, 'Category attribute label already exists');
  }

  const categoryAttribute = await prisma.categoryAttribute.create({
    data: {
      categoryId,
      attributeTypeId: payload.attributeTypeId,
      label: payload.label,
      isRequired: payload.isRequired,
      isFilterable: payload.isFilterable,
      options: payload.options ?? undefined,
      validation: payload.validation ?? undefined,
      sortOrder: payload.sortOrder ?? (await getNextSortOrder(categoryId))
    },
    include: categoryAttributeInclude({ includeUsage: true })
  });

  await auditLogService.createSafely({
    actorId: auth.userId,
    actorRole: auth.roles[0],
    action: 'CATEGORY_ATTRIBUTE_CREATED',
    entityType: 'CategoryAttribute',
    entityId: categoryAttribute.id,
    metadata: {
      categoryId,
      attribute: serializeCategoryAttribute(categoryAttribute)
    }
  });

  return serializeCategoryAttribute(categoryAttribute);
}

function buildAttributeUpdateData(payload) {
  const data = {};

  if (payload.label !== undefined) data.label = payload.label;
  if (payload.isRequired !== undefined) data.isRequired = payload.isRequired;
  if (payload.isFilterable !== undefined) data.isFilterable = payload.isFilterable;
  if (payload.options !== undefined) {
    data.options = payload.options === null ? Prisma.DbNull : payload.options;
  }
  if (payload.validation !== undefined) {
    data.validation = payload.validation === null ? Prisma.DbNull : payload.validation;
  }
  if (payload.sortOrder !== undefined) data.sortOrder = payload.sortOrder;
  if (payload.isActive !== undefined) data.isActive = payload.isActive;

  return data;
}

async function updateAttribute(categoryId, attributeId, auth, payload) {
  const existingAttribute = await prisma.categoryAttribute.findFirst({
    where: {
      id: attributeId,
      categoryId
    },
    include: categoryAttributeInclude({ includeUsage: true })
  });

  if (!existingAttribute) {
    throw new HttpError(404, 'Category attribute not found');
  }

  if (payload.isActive === true && existingAttribute.category.status === CATEGORY_STATUSES.ARCHIVED) {
    throw new HttpError(409, 'Attributes under an archived category cannot be activated');
  }

  if (payload.label !== undefined && payload.label !== existingAttribute.label) {
    const existingLabel = await prisma.categoryAttribute.findFirst({
      where: {
        categoryId,
        label: payload.label
      }
    });

    if (existingLabel) {
      throw new HttpError(409, 'Category attribute label already exists');
    }
  }

  assertCategoryAttributeConfiguration(
    existingAttribute.attributeType,
    payload.options !== undefined ? payload.options : existingAttribute.options,
    payload.validation !== undefined ? payload.validation : existingAttribute.validation
  );

  const data = buildAttributeUpdateData(payload);
  const categoryAttribute = await prisma.categoryAttribute.update({
    where: {
      id: attributeId
    },
    data,
    include: categoryAttributeInclude({ includeUsage: true })
  });

  await auditLogService.createSafely({
    actorId: auth.userId,
    actorRole: auth.roles[0],
    action: 'CATEGORY_ATTRIBUTE_UPDATED',
    entityType: 'CategoryAttribute',
    entityId: categoryAttribute.id,
    metadata: {
      categoryId,
      before: serializeCategoryAttribute(existingAttribute),
      after: serializeCategoryAttribute(categoryAttribute),
      changedFields: Object.keys(data)
    }
  });

  return serializeCategoryAttribute(categoryAttribute);
}

async function removeAttribute(categoryId, attributeId, auth) {
  const existingAttribute = await prisma.categoryAttribute.findFirst({
    where: {
      id: attributeId,
      categoryId
    },
    include: categoryAttributeInclude({ includeUsage: true })
  });

  if (!existingAttribute) {
    throw new HttpError(404, 'Category attribute not found');
  }

  const usageCount =
    (existingAttribute._count?.listingValues || 0) + (existingAttribute._count?.jobRequestValues || 0);

  if (usageCount > 0) {
    throw new HttpError(409, 'Category attribute is already in use and must be deactivated instead');
  }

  await prisma.categoryAttribute.delete({
    where: {
      id: attributeId
    }
  });

  await auditLogService.createSafely({
    actorId: auth.userId,
    actorRole: auth.roles[0],
    action: 'CATEGORY_ATTRIBUTE_REMOVED',
    entityType: 'CategoryAttribute',
    entityId: attributeId,
    metadata: {
      categoryId,
      removed: serializeCategoryAttribute(existingAttribute)
    }
  });

  return {
    removed: true,
    id: attributeId
  };
}

module.exports = {
  archive,
  create,
  createAttribute,
  getById,
  list,
  listAttributes,
  removeAttribute,
  slugify,
  update,
  updateAttribute
};
