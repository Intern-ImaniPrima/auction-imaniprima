const { MIGRATION_STATUSES, checksum, migrateStorage } = require('../storage-migration.service');

const FIXED_TIME = new Date('2026-08-12T04:00:00.000Z');

function storageKey(storageUrl) {
  if (typeof storageUrl !== 'string' || !storageUrl.startsWith('storage://')) {
    throw new Error('Invalid storage URL');
  }

  return storageUrl.slice('storage://'.length);
}

function createStorage(providerName, initialObjects = {}) {
  const objects = new Map(
    Object.entries(initialObjects).map(([key, value]) => {
      const entry = Buffer.isBuffer(value) ? { data: value } : value;
      return [
        key,
        {
          data: Buffer.from(entry.data),
          modifiedAt: new Date(entry.modifiedAt || FIXED_TIME),
          metadata: { ...(entry.metadata || {}) },
          contentType: entry.contentType || null,
          cacheControl: entry.cacheControl || null
        }
      ];
    })
  );
  const storage = {
    providerName,
    checkHealth: jest.fn().mockResolvedValue({ status: 'ok' }),
    objectKeyFromUrl: jest.fn(storageKey),
    listObjects: jest.fn(async (prefix) =>
      [...objects.entries()]
        .filter(([key]) => key.startsWith(`${prefix}/`))
        .map(([key, entry]) => ({
          key,
          storageUrl: `storage://${key}`,
          sizeBytes: entry.data.length,
          modifiedAt: new Date(entry.modifiedAt)
        }))
        .sort((left, right) => left.key.localeCompare(right.key))
    ),
    statObject: jest.fn(async (storageUrl) => {
      const key = storageKey(storageUrl);
      const entry = objects.get(key);
      if (!entry) return null;

      return {
        key,
        storageUrl: `storage://${key}`,
        sizeBytes: entry.data.length,
        modifiedAt: new Date(entry.modifiedAt),
        metadata: { ...entry.metadata },
        contentType: entry.contentType,
        cacheControl: entry.cacheControl
      };
    }),
    readObject: jest.fn(async (storageUrl) => {
      const key = storageKey(storageUrl);
      const entry = objects.get(key);
      if (!entry) throw new Error(`Missing object: ${key}`);
      return Buffer.from(entry.data);
    }),
    putObject: jest.fn(async (key, data, options = {}) => {
      objects.set(key, {
        data: Buffer.from(data),
        modifiedAt: new Date(FIXED_TIME),
        metadata: { ...(options.metadata || {}) },
        contentType: options.contentType || null,
        cacheControl: options.cacheControl || null
      });
      return {
        key,
        storageUrl: `storage://${key}`,
        sizeBytes: data.length
      };
    }),
    objects
  };

  return storage;
}

function media(id, key, sizeBytes, overrides = {}) {
  return {
    id,
    storageUrl: `storage://${key}`,
    thumbnailStorageUrl: null,
    mimeType: 'image/webp',
    sizeBytes,
    thumbnailSizeBytes: null,
    ...overrides
  };
}

function database({ mediaRecords = [], verificationRecords = [], evidenceRecords = [] } = {}) {
  return {
    assetMedia: { findMany: jest.fn().mockResolvedValue(mediaRecords) },
    verificationRequest: { findMany: jest.fn().mockResolvedValue(verificationRecords) },
    fulfillmentEvidence: { findMany: jest.fn().mockResolvedValue(evidenceRecords) }
  };
}

function objectStatuses(report) {
  return Object.fromEntries(report.objects.map((object) => [object.key, object.status]));
}

describe('Local to S3 storage migration', () => {
  it('plans referenced objects and reports local orphans without writing', async () => {
    const data = Buffer.from('listing image');
    const sourceStorage = createStorage('local', {
      'listings/referenced.webp': data,
      'listings/orphan.webp': Buffer.from('orphan')
    });
    const destinationStorage = createStorage('s3');

    const report = await migrateStorage({
      database: database({
        mediaRecords: [media('media-1', 'listings/referenced.webp', data.length)]
      }),
      sourceStorage,
      destinationStorage,
      now: () => FIXED_TIME
    });

    expect(report).toEqual(
      expect.objectContaining({
        mode: 'DRY_RUN',
        status: 'READY',
        sourceOrphanKeys: ['listings/orphan.webp']
      })
    );
    expect(report.objects).toEqual([
      expect.objectContaining({
        key: 'listings/referenced.webp',
        status: MIGRATION_STATUSES.PLANNED,
        checksumSha256: checksum(data)
      })
    ]);
    expect(report.totals).toEqual(
      expect.objectContaining({
        selectedObjects: 1,
        planned: 1,
        sourceOrphans: 1,
        bytesPlanned: data.length
      })
    );
    expect(destinationStorage.putObject).not.toHaveBeenCalled();
  });

  it('uploads, verifies, and checkpoints each object in apply mode', async () => {
    const data = Buffer.from('verification document');
    const key = 'verifications/document.pdf';
    const sourceStorage = createStorage('local', { [key]: data });
    const destinationStorage = createStorage('s3');
    const onCheckpoint = jest.fn().mockResolvedValue(undefined);

    const report = await migrateStorage({
      database: database({
        verificationRecords: [
          {
            id: 'verification-1',
            documentUrl: `storage://${key}`,
            documentMimeType: 'application/pdf',
            documentSizeBytes: data.length
          }
        ]
      }),
      sourceStorage,
      destinationStorage,
      dryRun: false,
      onCheckpoint,
      now: () => FIXED_TIME
    });

    expect(report.status).toBe('COMPLETED');
    expect(report.objects[0]).toEqual(
      expect.objectContaining({
        status: MIGRATION_STATUSES.MIGRATED,
        checksumSha256: checksum(data)
      })
    );
    expect(destinationStorage.putObject).toHaveBeenCalledWith(key, data, {
      contentType: 'application/pdf',
      cacheControl: 'private, no-store',
      metadata: {
        sha256: checksum(data),
        'migration-source': 'local'
      }
    });
    expect(destinationStorage.objects.get(key).data).toEqual(data);
    expect(onCheckpoint).toHaveBeenCalledWith(
      key,
      expect.objectContaining({
        storageUrl: `storage://${key}`,
        status: MIGRATION_STATUSES.MIGRATED,
        checksumSha256: checksum(data),
        sourceModifiedAt: FIXED_TIME.toISOString()
      })
    );
  });

  it('accepts identical destination content without replacing it', async () => {
    const data = Buffer.from('same file');
    const key = 'fulfillment-evidence/proof.pdf';
    const sourceStorage = createStorage('local', { [key]: data });
    const destinationStorage = createStorage('s3', { [key]: data });
    const onCheckpoint = jest.fn().mockResolvedValue(undefined);

    const report = await migrateStorage({
      database: database({
        evidenceRecords: [
          {
            id: 'evidence-1',
            storageUrl: `storage://${key}`,
            mimeType: 'application/pdf',
            sizeBytes: data.length
          }
        ]
      }),
      sourceStorage,
      destinationStorage,
      dryRun: false,
      onCheckpoint,
      now: () => FIXED_TIME
    });

    expect(report.objects[0].status).toBe(MIGRATION_STATUSES.ALREADY_PRESENT);
    expect(destinationStorage.putObject).not.toHaveBeenCalled();
    expect(onCheckpoint).toHaveBeenCalledTimes(1);
  });

  it('blocks different destination content unless overwrite is requested', async () => {
    const sourceData = Buffer.from('new content');
    const destinationData = Buffer.from('old content');
    const key = 'listings/conflict.webp';
    const sourceStorage = createStorage('local', { [key]: sourceData });
    const destinationStorage = createStorage('s3', { [key]: destinationData });
    const migrationDatabase = database({
      mediaRecords: [media('media-1', key, sourceData.length)]
    });

    const blocked = await migrateStorage({
      database: migrationDatabase,
      sourceStorage,
      destinationStorage,
      now: () => FIXED_TIME
    });

    expect(blocked.status).toBe('BLOCKED');
    expect(blocked.objects[0].status).toBe(MIGRATION_STATUSES.CONFLICT);
    expect(destinationStorage.putObject).not.toHaveBeenCalled();

    const plannedOverwrite = await migrateStorage({
      database: migrationDatabase,
      sourceStorage,
      destinationStorage,
      overwrite: true,
      now: () => FIXED_TIME
    });

    expect(plannedOverwrite.status).toBe('READY');
    expect(plannedOverwrite.objects[0].status).toBe(MIGRATION_STATUSES.PLANNED_OVERWRITE);
  });

  it('reports missing sources and database size mismatches as blockers', async () => {
    const wrongData = Buffer.from('short');
    const sourceStorage = createStorage('local', {
      'listings/wrong-size.webp': wrongData
    });
    const destinationStorage = createStorage('s3');

    const report = await migrateStorage({
      database: database({
        mediaRecords: [
          media('media-1', 'listings/missing.webp', 100),
          media('media-2', 'listings/wrong-size.webp', wrongData.length + 1)
        ]
      }),
      sourceStorage,
      destinationStorage,
      now: () => FIXED_TIME
    });

    expect(report.status).toBe('BLOCKED');
    expect(objectStatuses(report)).toEqual({
      'listings/missing.webp': MIGRATION_STATUSES.MISSING_SOURCE,
      'listings/wrong-size.webp': MIGRATION_STATUSES.SOURCE_SIZE_MISMATCH
    });
    expect(report.totals).toEqual(
      expect.objectContaining({
        missingSource: 1,
        sourceSizeMismatches: 1
      })
    );
  });

  it('resumes from a verified checkpoint without downloading source content again', async () => {
    const data = Buffer.from('already migrated');
    const key = 'listings/resumed.webp';
    const digest = checksum(data);
    const sourceStorage = createStorage('local', { [key]: data });
    const destinationStorage = createStorage('s3', {
      [key]: {
        data,
        metadata: { sha256: digest }
      }
    });

    const report = await migrateStorage({
      database: database({
        mediaRecords: [media('media-1', key, data.length)]
      }),
      sourceStorage,
      destinationStorage,
      dryRun: false,
      checkpoint: {
        [key]: {
          storageUrl: `storage://${key}`,
          sizeBytes: data.length,
          checksumSha256: digest,
          sourceModifiedAt: FIXED_TIME.toISOString()
        }
      },
      now: () => FIXED_TIME
    });

    expect(report.status).toBe('COMPLETED');
    expect(report.objects[0].status).toBe(MIGRATION_STATUSES.RESUMED);
    expect(sourceStorage.readObject).not.toHaveBeenCalled();
    expect(destinationStorage.readObject).not.toHaveBeenCalled();
    expect(destinationStorage.putObject).not.toHaveBeenCalled();
  });

  it('fails safely when a source object changes during its read', async () => {
    const data = Buffer.from('changing file');
    const key = 'listings/changing.webp';
    const sourceStorage = createStorage('local', { [key]: data });
    const destinationStorage = createStorage('s3');
    sourceStorage.readObject.mockImplementationOnce(async (storageUrl) => {
      const object = sourceStorage.objects.get(storageKey(storageUrl));
      object.modifiedAt = new Date('2026-08-12T04:01:00.000Z');
      return Buffer.from(object.data);
    });

    const report = await migrateStorage({
      database: database({
        mediaRecords: [media('media-1', key, data.length)]
      }),
      sourceStorage,
      destinationStorage,
      now: () => FIXED_TIME
    });

    expect(report.status).toBe('BLOCKED');
    expect(report.objects[0]).toEqual(
      expect.objectContaining({
        status: MIGRATION_STATUSES.FAILED,
        reason: 'Source object changed while it was being read; rerun the migration'
      })
    );
    expect(destinationStorage.putObject).not.toHaveBeenCalled();
  });

  it('keeps invalid references outside a selected namespace out of that run', async () => {
    const data = Buffer.from('selected listing');
    const key = 'listings/selected.webp';
    const report = await migrateStorage({
      database: database({
        mediaRecords: [media('media-1', key, data.length)],
        evidenceRecords: [
          {
            id: 'evidence-1',
            storageUrl: 'storage://verifications/wrong-namespace.pdf',
            mimeType: 'application/pdf',
            sizeBytes: 20
          }
        ]
      }),
      sourceStorage: createStorage('local', { [key]: data }),
      destinationStorage: createStorage('s3'),
      namespaces: ['listings'],
      now: () => FIXED_TIME
    });

    expect(report.status).toBe('READY');
    expect(report.issues).toEqual([]);
    expect(report.totals).toEqual(
      expect.objectContaining({
        databaseFields: 1,
        invalidReferences: 0,
        selectedObjects: 1
      })
    );
  });

  it('records one failed result when checkpoint persistence fails after upload', async () => {
    const data = Buffer.from('uploaded without checkpoint');
    const key = 'listings/checkpoint-failure.webp';
    const destinationStorage = createStorage('s3');

    const report = await migrateStorage({
      database: database({
        mediaRecords: [media('media-1', key, data.length)]
      }),
      sourceStorage: createStorage('local', { [key]: data }),
      destinationStorage,
      dryRun: false,
      onCheckpoint: jest.fn().mockRejectedValue(new Error('Checkpoint disk is full')),
      onProgress: () => {
        throw new Error('Progress output is unavailable');
      },
      now: () => FIXED_TIME
    });

    expect(report.status).toBe('PARTIAL');
    expect(report.objects).toEqual([
      expect.objectContaining({
        key,
        status: MIGRATION_STATUSES.FAILED,
        reason: 'Checkpoint disk is full'
      })
    ]);
    expect(report.totals).toEqual(
      expect.objectContaining({
        migrated: 0,
        failed: 1
      })
    );
    expect(destinationStorage.objects.get(key).data).toEqual(data);
  });
});
