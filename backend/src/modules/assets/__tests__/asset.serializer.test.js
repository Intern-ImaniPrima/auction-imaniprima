jest.mock('../../../utils/file-storage', () => ({
  toPublicUploadPath: jest.fn((storageUrl) => storageUrl.replace('storage://', '/uploads/'))
}));

const { serializeAssetMedia, serializeListingAttributeValue } = require('../asset.serializer');

describe('Asset serializer', () => {
  it('exposes processed image metadata and a dedicated thumbnail URL', () => {
    const createdAt = new Date('2026-08-03T00:00:00.000Z');

    expect(
      serializeAssetMedia({
        id: 'media-1',
        assetId: 'asset-1',
        storageUrl: 'storage://listings/image.webp',
        thumbnailStorageUrl: 'storage://listings/image-thumb.webp',
        originalName: 'venue.jpg',
        sourceMimeType: 'image/jpeg',
        sourceSizeBytes: 300000,
        mimeType: 'image/webp',
        sizeBytes: 90000,
        width: 1600,
        height: 1067,
        thumbnailSizeBytes: 12000,
        sortOrder: 0,
        createdAt
      })
    ).toEqual({
      id: 'media-1',
      assetId: 'asset-1',
      url: '/uploads/listings/image.webp',
      thumbnailUrl: '/uploads/listings/image-thumb.webp',
      originalName: 'venue.jpg',
      sourceMimeType: 'image/jpeg',
      sourceSizeBytes: 300000,
      mimeType: 'image/webp',
      sizeBytes: 90000,
      width: 1600,
      height: 1067,
      thumbnailSizeBytes: 12000,
      sortOrder: 0,
      createdAt
    });
  });

  it('keeps older media records compatible when processing metadata is absent', () => {
    expect(
      serializeAssetMedia({
        id: 'media-legacy',
        assetId: 'asset-1',
        storageUrl: 'storage://listings/legacy.png',
        thumbnailStorageUrl: null,
        originalName: 'legacy.png',
        mimeType: 'image/png',
        sizeBytes: 1000,
        sortOrder: 1,
        createdAt: null
      })
    ).toMatchObject({
      url: '/uploads/listings/legacy.png',
      thumbnailUrl: null,
      sourceMimeType: null,
      sourceSizeBytes: null,
      width: null,
      height: null,
      thumbnailSizeBytes: null
    });
  });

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
