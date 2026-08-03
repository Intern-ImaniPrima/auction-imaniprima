const { serializeListingAttributeValue } = require('../asset.serializer');

describe('Asset serializer', () => {
  it('keeps inactive category attribute metadata on historical listing values', () => {
    const result = serializeListingAttributeValue({
      id: 'value-1',
      assetId: 'asset-1',
      categoryAttributeId: 'attribute-1',
      value: 'LEGACY',
      normalizedText: 'LEGACY',
      normalizedNumber: null,
      normalizedBoolean: null,
      createdAt: new Date('2026-07-01T00:00:00.000Z'),
      updatedAt: new Date('2026-07-01T00:00:00.000Z'),
      categoryAttribute: {
        id: 'attribute-1',
        categoryId: 'category-1',
        attributeTypeId: 'type-1',
        label: 'Spesifikasi Lama',
        isRequired: false,
        isFilterable: false,
        isActive: false,
        options: null,
        validation: null,
        sortOrder: 4,
        attributeType: {
          id: 'type-1',
          code: 'TEXT_SPEC',
          name: 'Text Spec',
          valueType: 'TEXT'
        }
      }
    });

    expect(result.categoryAttribute).toMatchObject({
      id: 'attribute-1',
      label: 'Spesifikasi Lama',
      isActive: false
    });
    expect(result.value).toBe('LEGACY');
  });
});
