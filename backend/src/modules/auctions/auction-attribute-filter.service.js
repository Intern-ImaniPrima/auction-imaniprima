const prisma = require('../../config/prisma');
const { ATTRIBUTE_VALUE_TYPES } = require('../../constants/marketplace');
const HttpError = require('../../utils/http-error');
const {
  isMissingValue,
  normalizeText,
  normalizeBoolean,
  normalizeNumber,
  getFilterRawValue
} = require('../../utils/attribute-values');

function assertSingleSelectOption(categoryAttribute, value) {
  const options = categoryAttribute.options?.values;

  if (Array.isArray(options) && !options.includes(value)) {
    throw new HttpError(
      400,
      `Filter value for "${categoryAttribute.label}" is not one of the allowed options`
    );
  }
}

function buildRequestedAttributeValueCondition(categoryAttribute, filter) {
  const valueType = categoryAttribute.attributeType.valueType;
  const condition = {
    categoryAttributeId: categoryAttribute.id
  };

  if (valueType === ATTRIBUTE_VALUE_TYPES.NUMBER) {
    const numberFilter = {};

    if (filter.min !== undefined) numberFilter.gte = filter.min;
    if (filter.max !== undefined) numberFilter.lte = filter.max;

    if (filter.number !== undefined || filter.value !== undefined) {
      numberFilter.equals = normalizeNumber(
        filter.number ?? filter.value,
        'Numeric requested attribute filter must be a valid number'
      );
    }

    if (Object.keys(numberFilter).length === 0) {
      throw new HttpError(400, `Numeric filter value is required for "${categoryAttribute.label}"`);
    }

    condition.normalizedNumber = numberFilter;
    return condition;
  }

  if (valueType === ATTRIBUTE_VALUE_TYPES.BOOLEAN) {
    condition.normalizedBoolean =
      filter.boolean !== undefined
        ? filter.boolean
        : normalizeBoolean(filter.value, 'Boolean requested attribute filter must be true or false');
    return condition;
  }

  const rawValue = getFilterRawValue(filter);

  if (isMissingValue(rawValue)) {
    throw new HttpError(400, `Filter value is required for "${categoryAttribute.label}"`);
  }

  if (valueType === ATTRIBUTE_VALUE_TYPES.SINGLE_SELECT) {
    assertSingleSelectOption(categoryAttribute, rawValue);
    condition.normalizedText = {
      equals: normalizeText(rawValue),
      mode: 'insensitive'
    };
    return condition;
  }

  condition.normalizedText = {
    contains: normalizeText(rawValue),
    mode: 'insensitive'
  };
  return condition;
}

async function buildRequestedAttributeFilterConditions(query) {
  const filters = query.requestedAttributeFilters || [];

  if (filters.length === 0) {
    return [];
  }

  if (!query.serviceRequestCategoryId) {
    throw new HttpError(400, 'serviceRequestCategoryId is required when filtering by requested attributes');
  }

  const attributeIds = [...new Set(filters.map((filter) => filter.categoryAttributeId))];

  if (attributeIds.length !== filters.length) {
    throw new HttpError(400, 'Duplicate requested attribute filters are not allowed');
  }

  const categoryAttributes = await prisma.categoryAttribute.findMany({
    where: {
      id: {
        in: attributeIds
      },
      isActive: true
    },
    include: {
      attributeType: true
    }
  });

  const categoryAttributesById = new Map(categoryAttributes.map((attribute) => [attribute.id, attribute]));

  return filters.map((filter) => {
    const categoryAttribute = categoryAttributesById.get(filter.categoryAttributeId);

    if (!categoryAttribute) {
      throw new HttpError(404, 'Category attribute not found');
    }

    if (categoryAttribute.categoryId !== query.serviceRequestCategoryId) {
      throw new HttpError(400, 'Category attribute does not belong to the selected service request category');
    }

    if (!categoryAttribute.isFilterable) {
      throw new HttpError(400, `Attribute "${categoryAttribute.label}" is not filterable`);
    }

    return {
      serviceRequest: {
        is: {
          requestedAttributeValues: {
            some: buildRequestedAttributeValueCondition(categoryAttribute, filter)
          }
        }
      }
    };
  });
}

function applyServiceRequestFilters(where, query, requestedAttributeFilterConditions) {
  if (query.serviceRequestCategoryId) {
    where.serviceRequest = {
      is: {
        categoryId: query.serviceRequestCategoryId
      }
    };
  }

  if (requestedAttributeFilterConditions.length > 0) {
    where.AND = [...(where.AND || []), ...requestedAttributeFilterConditions];
  }
}

module.exports = { buildRequestedAttributeFilterConditions, applyServiceRequestFilters };
