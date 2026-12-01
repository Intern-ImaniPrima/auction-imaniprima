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

function buildAttributeValueCondition(categoryAttribute, filter) {
  const valueType = categoryAttribute.attributeType.valueType;
  const condition = {
    categoryAttributeId: categoryAttribute.id
  };

  if (valueType === ATTRIBUTE_VALUE_TYPES.NUMBER) {
    const numberFilter = {};

    if (filter.min !== undefined) numberFilter.gte = filter.min;
    if (filter.max !== undefined) numberFilter.lte = filter.max;

    if (filter.number !== undefined || filter.value !== undefined) {
      numberFilter.equals = normalizeNumber(filter.number ?? filter.value);
    }

    if (Object.keys(numberFilter).length === 0) {
      throw new HttpError(400, `Numeric filter value is required for "${categoryAttribute.label}"`);
    }

    condition.normalizedNumber = numberFilter;
    return condition;
  }

  if (valueType === ATTRIBUTE_VALUE_TYPES.BOOLEAN) {
    condition.normalizedBoolean =
      filter.boolean !== undefined ? filter.boolean : normalizeBoolean(filter.value);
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

async function buildAttributeFilterConditions(query, options = {}) {
  const filters = query.attributeFilters || [];
  const publicView = Boolean(options.publicView);

  if (filters.length === 0) {
    return [];
  }

  if (!query.categoryId) {
    throw new HttpError(400, 'categoryId is required when filtering by category attributes');
  }

  const attributeIds = [...new Set(filters.map((filter) => filter.categoryAttributeId))];

  if (attributeIds.length !== filters.length) {
    throw new HttpError(400, 'Duplicate category attribute filters are not allowed');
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

  return filters.flatMap((filter) => {
    const categoryAttribute = categoryAttributesById.get(filter.categoryAttributeId);

    if (!categoryAttribute) {
      throw new HttpError(404, 'Category attribute not found');
    }

    if (categoryAttribute.categoryId !== query.categoryId) {
      throw new HttpError(400, 'Category attribute does not belong to the selected category');
    }

    if (!categoryAttribute.isFilterable) {
      throw new HttpError(400, `Attribute "${categoryAttribute.label}" is not filterable`);
    }

    if (
      publicView &&
      (categoryAttribute.attributeType?.valueType === ATTRIBUTE_VALUE_TYPES.LOCATION ||
        categoryAttribute.attributeType?.code === 'LOCATION')
    ) {
      return [];
    }

    return [
      {
        attributeValues: {
          some: buildAttributeValueCondition(categoryAttribute, filter)
        }
      }
    ];
  });
}

module.exports = { buildAttributeFilterConditions };
