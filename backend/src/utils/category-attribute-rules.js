const { ATTRIBUTE_VALUE_TYPES } = require('../constants/marketplace');
const HttpError = require('./http-error');

function optionalFiniteNumber(value, fieldName) {
  if (value === undefined || value === null) {
    return null;
  }

  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new HttpError(400, `${fieldName} must be a finite number`);
  }

  return value;
}

function numericConstraints(validation) {
  const normalizedValidation =
    validation && typeof validation === 'object' && !Array.isArray(validation) ? validation : {};
  const minimum = optionalFiniteNumber(normalizedValidation.min, 'Numeric validation min');
  const maximum = optionalFiniteNumber(normalizedValidation.max, 'Numeric validation max');

  if (minimum !== null && maximum !== null && minimum > maximum) {
    throw new HttpError(400, 'Numeric validation min cannot be greater than max');
  }

  return {
    minimum,
    maximum
  };
}

function assertSingleSelectOptions(options) {
  const values = options?.values;

  if (!Array.isArray(values) || values.length < 2) {
    throw new HttpError(400, 'Single-select attributes require at least two options');
  }

  const normalizedValues = values.map((value) => (typeof value === 'string' ? value.trim() : ''));

  if (normalizedValues.some((value) => value.length === 0 || value.length > 120)) {
    throw new HttpError(400, 'Single-select options must be non-empty strings up to 120 characters');
  }

  if (new Set(normalizedValues).size !== normalizedValues.length) {
    throw new HttpError(400, 'Single-select options must be unique');
  }
}

function assertCategoryAttributeConfiguration(attributeType, options, validation) {
  if (attributeType.valueType === ATTRIBUTE_VALUE_TYPES.NUMBER) {
    numericConstraints(validation);
  }

  if (attributeType.valueType === ATTRIBUTE_VALUE_TYPES.SINGLE_SELECT) {
    assertSingleSelectOptions(options);
  }
}

function normalizeAndValidateNumericAttributeValue(categoryAttribute, value) {
  const numberValue = Number(value);

  if (!Number.isFinite(numberValue)) {
    throw new HttpError(400, 'Numeric attribute value must be a valid number');
  }

  const { minimum, maximum } = numericConstraints(categoryAttribute.validation);

  if (minimum !== null && numberValue < minimum) {
    throw new HttpError(400, `Attribute "${categoryAttribute.label}" must be at least ${minimum}`);
  }

  if (maximum !== null && numberValue > maximum) {
    throw new HttpError(400, `Attribute "${categoryAttribute.label}" must be at most ${maximum}`);
  }

  return numberValue;
}

module.exports = {
  assertCategoryAttributeConfiguration,
  normalizeAndValidateNumericAttributeValue,
  numericConstraints
};
