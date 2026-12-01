const { ATTRIBUTE_VALUE_TYPES } = require('../constants/marketplace');
const HttpError = require('./http-error');

const MAX_ATTRIBUTE_NUMBER = 999999999999.99;

function optionalFiniteNumber(value, fieldName) {
  if (value === undefined || value === null) {
    return null;
  }

  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new HttpError(400, `${fieldName} must be a finite number`);
  }

  if (Math.abs(value) > MAX_ATTRIBUTE_NUMBER) {
    throw new HttpError(400, `${fieldName} must be within supported numeric bounds`);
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

  if (options.labels !== undefined) {
    const labels = options.labels;
    if (!labels || typeof labels !== 'object' || Array.isArray(labels)) {
      throw new HttpError(400, 'Option labels must be an object');
    }
    for (const [value, label] of Object.entries(labels)) {
      if (!values.includes(value) || typeof label !== 'string' || !label.trim() || label.length > 140) {
        throw new HttpError(
          400,
          'Option labels must reference configured values and contain 1 to 140 characters'
        );
      }
    }
  }
}

function assertCategoryAttributeConfiguration(attributeType, options, validation) {
  if (
    options?.addressSource !== undefined &&
    (attributeType.valueType !== ATTRIBUTE_VALUE_TYPES.LOCATION ||
      !['PRIMARY_AREA', 'MANUAL'].includes(options.addressSource))
  ) {
    throw new HttpError(400, 'Address source must be PRIMARY_AREA or MANUAL on a location attribute');
  }
  if (options?.labels !== undefined && attributeType.valueType !== ATTRIBUTE_VALUE_TYPES.SINGLE_SELECT) {
    throw new HttpError(400, 'Option labels apply only to single-select attributes');
  }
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

  if (Math.abs(numberValue) > MAX_ATTRIBUTE_NUMBER) {
    throw new HttpError(400, `Attribute "${categoryAttribute.label}" exceeds supported numeric bounds`);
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
