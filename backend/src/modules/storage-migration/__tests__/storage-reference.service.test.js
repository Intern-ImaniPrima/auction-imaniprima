const { collectStorageReferences } = require('../storage-reference.service');

function database({ media = [], verifications = [], evidence = [] } = {}) {
  return {
    assetMedia: {
      findMany: jest.fn().mockResolvedValue(media)
    },
    verificationRequest: {
      findMany: jest.fn().mockResolvedValue(verifications)
    },
    fulfillmentEvidence: {
      findMany: jest.fn().mockResolvedValue(evidence)
    }
  };
}

const storage = {
  objectKeyFromUrl(value) {
    if (typeof value !== 'string' || !value.startsWith('storage://')) {
      throw new Error('Invalid storage URL');
    }

    const key = value.slice('storage://'.length);
    if (!key || key.includes('..')) throw new Error('Invalid storage key');
    return key;
  }
};

describe('Storage reference catalog', () => {
  it('deduplicates managed objects and reports external or misplaced references', async () => {
    const sharedUrl = 'storage://listings/shared.webp';
    const result = await collectStorageReferences(
      database({
        media: [
          {
            id: 'media-1',
            storageUrl: sharedUrl,
            thumbnailStorageUrl: sharedUrl,
            mimeType: 'image/webp',
            sizeBytes: 12,
            thumbnailSizeBytes: 12
          }
        ],
        verifications: [
          {
            id: 'verification-1',
            documentUrl: 'https://legacy.example.test/document.pdf',
            documentMimeType: 'application/pdf',
            documentSizeBytes: 100
          }
        ],
        evidence: [
          {
            id: 'evidence-1',
            storageUrl: 'storage://verifications/wrong-folder.pdf',
            mimeType: 'application/pdf',
            sizeBytes: 50
          }
        ]
      }),
      storage
    );

    expect(result.totals).toEqual({
      databaseFields: 4,
      managedReferences: 2,
      uniqueManagedObjects: 1,
      externalReferences: 1,
      invalidReferences: 1
    });
    expect(result.objects).toEqual([
      expect.objectContaining({
        key: 'listings/shared.webp',
        storageUrl: sharedUrl,
        namespace: 'listings',
        contentType: 'image/webp',
        expectedSizeBytes: 12,
        cacheControl: 'public, max-age=86400, immutable',
        references: expect.arrayContaining([
          expect.objectContaining({ field: 'storageUrl' }),
          expect.objectContaining({ field: 'thumbnailStorageUrl' })
        ])
      })
    ]);
    expect(result.issues.map((issue) => issue.code)).toEqual(['EXTERNAL_REFERENCE', 'NAMESPACE_MISMATCH']);
    expect(result.totalsByNamespace).toEqual(
      expect.objectContaining({
        listings: {
          databaseFields: 2,
          managedReferences: 2,
          uniqueManagedObjects: 1,
          externalReferences: 0,
          invalidReferences: 0
        },
        verifications: expect.objectContaining({ externalReferences: 1 }),
        'fulfillment-evidence': expect.objectContaining({ invalidReferences: 1 })
      })
    );
  });

  it('excludes a key when database references disagree about its metadata', async () => {
    const result = await collectStorageReferences(
      database({
        media: [
          {
            id: 'media-1',
            storageUrl: 'storage://listings/conflict.webp',
            thumbnailStorageUrl: null,
            mimeType: 'image/webp',
            sizeBytes: 10,
            thumbnailSizeBytes: null
          },
          {
            id: 'media-2',
            storageUrl: 'storage://listings/conflict.webp',
            thumbnailStorageUrl: null,
            mimeType: 'image/webp',
            sizeBytes: 20,
            thumbnailSizeBytes: null
          }
        ]
      }),
      storage
    );

    expect(result.objects).toEqual([]);
    expect(result.totals).toEqual(
      expect.objectContaining({
        managedReferences: 2,
        uniqueManagedObjects: 0,
        invalidReferences: 1
      })
    );
    expect(result.issues).toEqual([
      expect.objectContaining({
        code: 'CONFLICTING_REFERENCE_METADATA',
        storageUrl: 'storage://listings/conflict.webp'
      })
    ]);
  });
});
