const {
  CUTOVER_VERIFICATION_STATUSES,
  checksum,
  verifyStorageCutover
} = require('../storage-cutover-verification.service');

const FIXED_TIME = new Date('2026-08-12T07:00:00.000Z');

function storageKey(storageUrl) {
  if (typeof storageUrl !== 'string' || !storageUrl.startsWith('storage://')) {
    throw new Error('Invalid storage URL');
  }

  const key = storageUrl.slice('storage://'.length);
  if (!key || key.includes('..')) throw new Error('Invalid storage key');
  return key;
}

function createDestination(initialObjects = {}) {
  const objects = new Map(
    Object.entries(initialObjects).map(([key, value]) => {
      const entry = Buffer.isBuffer(value) ? { data: value } : value;
      return [
        key,
        {
          data: Buffer.from(entry.data),
          modifiedAt: new Date(entry.modifiedAt || FIXED_TIME),
          metadata: { ...(entry.metadata || {}) }
        }
      ];
    })
  );

  return {
    providerName: 's3',
    checkHealth: jest.fn().mockResolvedValue({ status: 'ok' }),
    objectKeyFromUrl: jest.fn(storageKey),
    statObject: jest.fn(async (storageUrl) => {
      const key = storageKey(storageUrl);
      const object = objects.get(key);
      if (!object) return null;

      return {
        key,
        storageUrl: `storage://${key}`,
        sizeBytes: object.data.length,
        modifiedAt: new Date(object.modifiedAt),
        metadata: { ...object.metadata }
      };
    }),
    readObject: jest.fn(async (storageUrl) => {
      const object = objects.get(storageKey(storageUrl));
      if (!object) throw new Error('Object is missing');
      return Buffer.from(object.data);
    }),
    objects
  };
}

function media(id, key, sizeBytes) {
  return {
    id,
    storageUrl: `storage://${key}`,
    thumbnailStorageUrl: null,
    mimeType: 'image/webp',
    sizeBytes,
    thumbnailSizeBytes: null
  };
}

function verification(id, key, sizeBytes) {
  return {
    id,
    documentUrl: `storage://${key}`,
    documentMimeType: 'application/pdf',
    documentSizeBytes: sizeBytes
  };
}

function evidence(id, storageUrl, sizeBytes) {
  return {
    id,
    storageUrl,
    mimeType: 'application/pdf',
    sizeBytes
  };
}

function database({ mediaRecords = [], verificationRecords = [], evidenceRecords = [] } = {}) {
  return {
    assetMedia: { findMany: jest.fn().mockResolvedValue(mediaRecords) },
    verificationRequest: { findMany: jest.fn().mockResolvedValue(verificationRecords) },
    fulfillmentEvidence: { findMany: jest.fn().mockResolvedValue(evidenceRecords) }
  };
}

function statuses(report) {
  return Object.fromEntries(report.objects.map((object) => [object.key, object.status]));
}

describe('S3 storage cutover verification', () => {
  it('is ready when every destination object matches a trusted checksum', async () => {
    const listingData = Buffer.from('listing image');
    const verificationData = Buffer.from('verification document');
    const listingKey = 'listings/image.webp';
    const verificationKey = 'verifications/document.pdf';
    const destinationStorage = createDestination({
      [listingKey]: {
        data: listingData,
        metadata: { sha256: checksum(listingData) }
      },
      [verificationKey]: {
        data: verificationData,
        metadata: { sha256: checksum(verificationData).toUpperCase() }
      }
    });

    const report = await verifyStorageCutover({
      database: database({
        mediaRecords: [media('media-1', listingKey, listingData.length)],
        verificationRecords: [verification('verification-1', verificationKey, verificationData.length)]
      }),
      destinationStorage,
      checkpoint: {
        [listingKey]: {
          checksumSha256: checksum(listingData)
        }
      },
      now: () => FIXED_TIME
    });

    expect(report).toEqual(
      expect.objectContaining({
        mode: 'CUTOVER_VERIFY',
        status: 'READY',
        ready: true,
        scopeComplete: true
      })
    );
    expect(statuses(report)).toEqual({
      [listingKey]: CUTOVER_VERIFICATION_STATUSES.VERIFIED,
      [verificationKey]: CUTOVER_VERIFICATION_STATUSES.VERIFIED
    });
    expect(report.objects).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          key: listingKey,
          baselineSource: 'CHECKPOINT_AND_OBJECT_METADATA'
        }),
        expect.objectContaining({
          key: verificationKey,
          baselineSource: 'OBJECT_METADATA'
        })
      ])
    );
    expect(report.totals).toEqual(
      expect.objectContaining({
        selectedObjects: 2,
        verified: 2,
        bytesVerified: listingData.length + verificationData.length
      })
    );
  });

  it('requires review when readable objects have no trusted checksum baseline', async () => {
    const data = Buffer.from('legacy object');
    const key = 'listings/legacy.webp';

    const report = await verifyStorageCutover({
      database: database({
        mediaRecords: [media('media-1', key, data.length)]
      }),
      destinationStorage: createDestination({ [key]: data }),
      now: () => FIXED_TIME
    });

    expect(report.status).toBe('REVIEW_REQUIRED');
    expect(report.ready).toBe(false);
    expect(report.objects[0]).toEqual(
      expect.objectContaining({
        status: CUTOVER_VERIFICATION_STATUSES.UNBASELINED,
        checksumSha256: checksum(data)
      })
    );
  });

  it('blocks missing, corrupt, conflicting, and invalid destination state', async () => {
    const sizeData = Buffer.from('short');
    const corruptData = Buffer.from('corrupt');
    const conflictData = Buffer.from('conflict');
    const invalidData = Buffer.from('invalid baseline');
    const sizeKey = 'listings/size.webp';
    const corruptKey = 'listings/corrupt.webp';
    const conflictKey = 'verifications/conflict.pdf';
    const invalidKey = 'verifications/invalid.pdf';
    const destinationStorage = createDestination({
      [sizeKey]: {
        data: sizeData,
        metadata: { sha256: checksum(sizeData) }
      },
      [corruptKey]: {
        data: corruptData,
        metadata: { sha256: checksum(Buffer.from('expected')) }
      },
      [conflictKey]: {
        data: conflictData,
        metadata: { sha256: checksum(Buffer.from('metadata value')) }
      },
      [invalidKey]: {
        data: invalidData,
        metadata: { sha256: 'not-a-checksum' }
      }
    });

    const report = await verifyStorageCutover({
      database: database({
        mediaRecords: [
          media('media-1', 'listings/missing.webp', 20),
          media('media-2', sizeKey, sizeData.length + 1),
          media('media-3', corruptKey, corruptData.length)
        ],
        verificationRecords: [
          verification('verification-1', conflictKey, conflictData.length),
          verification('verification-2', invalidKey, invalidData.length)
        ],
        evidenceRecords: [evidence('evidence-1', 'storage://verifications/wrong-namespace.pdf', 30)]
      }),
      destinationStorage,
      checkpoint: {
        [conflictKey]: {
          checksumSha256: checksum(conflictData)
        }
      },
      now: () => FIXED_TIME
    });

    expect(report.status).toBe('BLOCKED');
    expect(report.ready).toBe(false);
    expect(statuses(report)).toEqual({
      'listings/corrupt.webp': CUTOVER_VERIFICATION_STATUSES.CHECKSUM_MISMATCH,
      'listings/missing.webp': CUTOVER_VERIFICATION_STATUSES.MISSING,
      [sizeKey]: CUTOVER_VERIFICATION_STATUSES.SIZE_MISMATCH,
      [conflictKey]: CUTOVER_VERIFICATION_STATUSES.BASELINE_CONFLICT,
      [invalidKey]: CUTOVER_VERIFICATION_STATUSES.INVALID_BASELINE
    });
    expect(report.totals).toEqual(
      expect.objectContaining({
        invalidReferences: 1,
        missing: 1,
        sizeMismatches: 1,
        checksumMismatches: 1,
        baselineConflicts: 1,
        invalidBaselines: 1
      })
    );
  });

  it('marks a limited verification as partial even when selected objects pass', async () => {
    const firstData = Buffer.from('first');
    const secondData = Buffer.from('second');
    const firstKey = 'listings/first.webp';
    const secondKey = 'listings/second.webp';
    const destinationStorage = createDestination({
      [firstKey]: { data: firstData, metadata: { sha256: checksum(firstData) } },
      [secondKey]: { data: secondData, metadata: { sha256: checksum(secondData) } }
    });

    const report = await verifyStorageCutover({
      database: database({
        mediaRecords: [
          media('media-1', firstKey, firstData.length),
          media('media-2', secondKey, secondData.length)
        ]
      }),
      destinationStorage,
      namespaces: ['listings'],
      limit: 1,
      now: () => FIXED_TIME
    });

    expect(report.status).toBe('PARTIAL_SCOPE');
    expect(report.scopeComplete).toBe(false);
    expect(report.totals).toEqual(
      expect.objectContaining({
        scopedObjects: 2,
        selectedObjects: 1,
        remainingObjects: 1,
        verified: 1
      })
    );
  });

  it('fails safely when an object changes while being read', async () => {
    const data = Buffer.from('changing destination');
    const key = 'listings/changing.webp';
    const destinationStorage = createDestination({
      [key]: { data, metadata: { sha256: checksum(data) } }
    });
    destinationStorage.readObject.mockImplementationOnce(async (storageUrl) => {
      const object = destinationStorage.objects.get(storageKey(storageUrl));
      object.modifiedAt = new Date('2026-08-12T07:01:00.000Z');
      return Buffer.from(object.data);
    });

    const report = await verifyStorageCutover({
      database: database({
        mediaRecords: [media('media-1', key, data.length)]
      }),
      destinationStorage,
      onProgress: () => {
        throw new Error('Progress stream unavailable');
      },
      now: () => FIXED_TIME
    });

    expect(report.status).toBe('BLOCKED');
    expect(report.objects).toEqual([
      expect.objectContaining({
        status: CUTOVER_VERIFICATION_STATUSES.FAILED,
        reason: 'Destination object changed while it was being verified; rerun verification'
      })
    ]);
  });
});
