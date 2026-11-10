const { serializeAttributeType } = require('../attribute-types/attribute-type.serializer');

function serializeCategoryAttribute(attribute) {
  return {
    id: attribute.id,
    categoryId: attribute.categoryId,
    attributeTypeId: attribute.attributeTypeId,
    label: attribute.label,
    isRequired: attribute.isRequired,
    isFilterable: attribute.isFilterable,
    options: attribute.options || null,
    validation: attribute.validation || null,
    sortOrder: attribute.sortOrder,
    isActive: attribute.isActive ?? true,
    usage: attribute._count
      ? {
          listingValues: attribute._count.listingValues,
          jobRequestValues: attribute._count.jobRequestValues,
          total: attribute._count.listingValues + attribute._count.jobRequestValues
        }
      : undefined,
    createdAt: attribute.createdAt,
    updatedAt: attribute.updatedAt,
    attributeType: attribute.attributeType ? serializeAttributeType(attribute.attributeType) : undefined
  };
}

function serializeCategory(category) {
  return {
    id: category.id,
    name: category.name,
    slug: category.slug,
    description: category.description,
    durationUnit: category.durationUnit,
    trackingEnabled: Boolean(category.trackingEnabled),
    status: category.status,
    createdAt: category.createdAt,
    updatedAt: category.updatedAt,
    attributes: category.attributes ? category.attributes.map(serializeCategoryAttribute) : undefined
  };
}

function categoryAttributeInclude({ includeUsage = false } = {}) {
  return {
    attributeType: true,
    category: true,
    ...(includeUsage
      ? {
          _count: {
            select: {
              listingValues: true,
              jobRequestValues: true
            }
          }
        }
      : {})
  };
}

function categoryInclude({ includeInactiveAttributes = false, includeUsage = false } = {}) {
  return {
    attributes: {
      ...(!includeInactiveAttributes
        ? {
            where: {
              isActive: true
            }
          }
        : {}),
      orderBy: {
        sortOrder: 'asc'
      },
      include: categoryAttributeInclude({ includeUsage })
    }
  };
}

module.exports = {
  categoryAttributeInclude,
  categoryInclude,
  serializeCategory,
  serializeCategoryAttribute
};
