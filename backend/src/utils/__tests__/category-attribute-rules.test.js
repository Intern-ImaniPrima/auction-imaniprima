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
  it('validates location semantics without category-name-specific branches', () => {
    const type = { valueType: ATTRIBUTE_VALUE_TYPES.LOCATION };
    for (const addressSource of ['PRIMARY_AREA', 'MANUAL']) {
      expect(() => assertCategoryAttributeConfiguration(type, { addressSource })).not.toThrow();
    }
    expect(() => assertCategoryAttributeConfiguration(type, { addressSource: 'invented' })).toThrow(
      'Address source'
    );
    expect(() =>
      assertCategoryAttributeConfiguration({ valueType: 'NUMBER' }, { addressSource: 'PRIMARY_AREA' })
    ).toThrow('Address source');
  });

  it('accepts display labels only for configured select values and bounds their length', () => {
    const type = { valueType: ATTRIBUTE_VALUE_TYPES.SINGLE_SELECT };
    expect(() =>
      assertCategoryAttributeConfiguration(type, { values: ['A', 'B'], labels: { A: 'Pilihan A' } })
    ).not.toThrow();
    for (const labels of [
      [],
      null,
      { OTHER: 'Tidak dikenal' },
      { A: '' },
      { A: 12 },
      { A: 'x'.repeat(141) }
    ]) {
      expect(() => assertCategoryAttributeConfiguration(type, { values: ['A', 'B'], labels })).toThrow();
    }
    expect(() =>
      assertCategoryAttributeConfiguration({ valueType: 'TEXT' }, { labels: { A: 'Pilihan' } })
    ).toThrow('single-select');
  });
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
    expect(() => numericConstraints({ min: '10' })).toThrow('Numeric validation min must be a finite number');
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

  it('rejects numeric attribute values and constraints exceeding DECIMAL(14,2) bounds', () => {
    expect(() =>
      normalizeAndValidateNumericAttributeValue(createAttribute({ validation: null }), 1000000000000)
    ).toThrow('exceeds supported numeric bounds');
    expect(() => numericConstraints({ max: 1000000000000 })).toThrow('within supported numeric bounds');
  });
});
