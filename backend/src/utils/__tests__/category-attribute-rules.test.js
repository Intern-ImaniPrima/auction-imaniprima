const { ATTRIBUTE_VALUE_TYPES } = require('../../constants/marketplace');
const {
  assertCategoryAttributeConfiguration,
  normalizeAndValidateNumericAttributeValue,
  numericConstraints
} = require('../category-attribute-rules');

function createAttribute(overrides = {}) {
  return {
    label: 'Beban Maksimum',
    validation: {
      min: 10,
      max: 50
    },
    ...overrides
  };
}

describe('Category attribute rules', () => {
  it('normalizes a numeric value inside the configured range', () => {
    expect(normalizeAndValidateNumericAttributeValue(createAttribute(), '25')).toBe(25);
  });

  it('rejects a numeric value below the configured minimum', () => {
    expect(() => normalizeAndValidateNumericAttributeValue(createAttribute(), 5)).toThrow(
      'Attribute "Beban Maksimum" must be at least 10'
    );
  });

  it('rejects a numeric value above the configured maximum', () => {
    expect(() => normalizeAndValidateNumericAttributeValue(createAttribute(), 75)).toThrow(
      'Attribute "Beban Maksimum" must be at most 50'
    );
  });

  it('rejects malformed numeric constraints', () => {
    expect(() => numericConstraints({ min: '10' })).toThrow(
      'Numeric validation min must be a finite number'
    );
    expect(() => numericConstraints({ min: 50, max: 10 })).toThrow(
      'Numeric validation min cannot be greater than max'
    );
  });

  it('requires at least two unique options for single-select attributes', () => {
    const attributeType = {
      valueType: ATTRIBUTE_VALUE_TYPES.SINGLE_SELECT
    };

    expect(() =>
      assertCategoryAttributeConfiguration(attributeType, {
        values: ['BARU']
      })
    ).toThrow('Single-select attributes require at least two options');
    expect(() =>
      assertCategoryAttributeConfiguration(attributeType, {
        values: ['BARU', 'BARU']
      })
    ).toThrow('Single-select options must be unique');
    expect(() =>
      assertCategoryAttributeConfiguration(attributeType, {
        values: ['BARU', 'BAIK']
      })
    ).not.toThrow();
  });
});
