const {
  OPERATIONAL_ALERT_CODES,
  OPERATIONAL_HEALTH_STATUSES
} = require('../../../constants/admin-dashboard');
const storageDiagnosticsService = require('../storage-diagnostics.service');

const now = new Date('2026-08-03T12:00:00.000Z');

function storedObject(namespace, name, sizeBytes, ageHours) {
  return {
    key: `${namespace}/${name}`,
    storageUrl: `storage://${namespace}/${name}`,
    sizeBytes,
    modifiedAt: new Date(now.getTime() - ageHours * 60 * 60 * 1000)
  };
}

function createStorage({ healthy = true, inventories = {}, unavailableNamespaces = [] } = {}) {
  return {
    providerName: 'local',
    checkHealth: healthy
      ? jest.fn().mockResolvedValue({ status: 'ok' })
      : jest.fn().mockRejectedValue(new Error('private provider failure')),
    listObjects: jest.fn(async (namespace) => {
      if (unavailableNamespaces.includes(namespace)) {
        throw new Error(`private inventory failure: ${namespace}`);
      }

      return inventories[namespace] || [];
    }),
    objectKeyFromUrl: jest.fn((storageUrl) => {
      if (!storageUrl.startsWith('storage://')) {
        throw new TypeError('Invalid managed storage URL');
      }

      const key = storageUrl.slice('storage://'.length);
      if (!key || key.includes('..')) {
        throw new TypeError('Invalid managed storage key');
      }

      return key;
    }),
    toStorageUrl: jest.fn((key) => `storage://${key}`)
  };
}

function createDatabase({
  fulfillmentEvidence = [],
  media = [],
  verificationRequests = [],
  cleanupRuns = {}
} = {}) {
  return {
    fulfillmentEvidence: {
      findMany: jest.fn().mockResolvedValue(fulfillmentEvidence)
    },
    assetMedia: {
      findMany: jest.fn().mockResolvedValue(media)
    },
    verificationRequest: {
      findMany: jest.fn().mockResolvedValue(verificationRequests)
    },
    storageCleanupRun: {
      findFirst: jest.fn(({ where }) => Promise.resolve(cleanupRuns[where.namespace] || null))
    }
  };
}

function neverRunCleanup() {
  return {
    status: 'NEVER_RUN',
    currentRunStartedAt: null,
    lastRun: null
  };
}

describe('Storage diagnostics service', () => {
  it('aggregates storage integrity without exposing object names or managed URLs', async () => {
    const listingMain = storedObject('listings', 'listing-main.webp', 100, 72);
    const listingOldOrphan = storedObject('listings', 'listing-old-orphan.webp', 50, 48);
    const listingRecentOrphan = storedObject('listings', 'listing-recent-orphan.webp', 25, 2);
    const verificationDocument = storedObject('verifications', 'identity.pdf', 200, 72);
    const verificationOrphan = storedObject('verifications', 'verification-orphan.pdf', 75, 48);
    const fulfillmentDocument = storedObject('fulfillment-evidence', 'signed-handover.pdf', 300, 72);
    const missingThumbnailUrl = 'storage://listings/private-missing-thumbnail.webp';
    const storage = createStorage({
      inventories: {
        listings: [listingMain, listingOldOrphan, listingRecentOrphan],
        verifications: [verificationDocument, verificationOrphan],
        'fulfillment-evidence': [fulfillmentDocument]
      }
    });
    const database = createDatabase({
      fulfillmentEvidence: [{ storageUrl: fulfillmentDocument.storageUrl }],
      media: [
        {
          storageUrl: listingMain.storageUrl,
          thumbnailStorageUrl: missingThumbnailUrl
        }
      ],
      verificationRequests: [
        { documentUrl: verificationDocument.storageUrl },
        { documentUrl: 'https://legacy.example/private-document.pdf' }
      ]
    });
    const listingCleanupStatus = jest.fn(() => ({
      status: 'SUCCEEDED',
      currentRunStartedAt: null,
      lastRun: {
        status: 'SUCCEEDED',
        startedAt: new Date('2026-08-03T10:00:00.000Z'),
        completedAt: new Date('2026-08-03T10:00:01.000Z'),
        result: {
          scanned: 3,
          eligible: 2,
          orphaned: 1,
          attempted: 1,
          deleted: 1,
          alreadyMissing: 0,
          failed: 0,
          deferred: 0,
          cutoff: new Date('2026-08-02T10:00:00.000Z'),
          storageUrl: 'storage://listings/should-never-be-serialized.webp'
        }
      }
    }));

    const result = await storageDiagnosticsService.getDiagnostics({
      now,
      storage,
      database,
      listingCleanupStatus,
      verificationCleanupStatus: neverRunCleanup
    });

    expect(result.status).toBe(OPERATIONAL_HEALTH_STATUSES.CRITICAL);
    expect(result.provider).toEqual({ name: 'local', status: 'ok', reason: null });
    expect(result.totals).toEqual({
      storedObjects: 6,
      storedBytes: 750,
      managedReferences: 4,
      externalReferences: 1,
      invalidReferences: 0,
      missingReferences: 1,
      orphanObjects: 3,
      eligibleOrphanObjects: 2
    });
    expect(result.namespaces.listings).toMatchObject({
      inventory: { available: true, objects: 3, bytes: 175 },
      references: {
        databaseFields: 2,
        managedFields: 2,
        managedObjects: 2,
        missingObjects: 1
      },
      orphaned: {
        objects: 2,
        bytes: 75,
        eligibleObjects: 1,
        eligibleBytes: 50
      },
      cleanup: {
        status: 'SUCCEEDED'
      }
    });
    expect(result.namespaces.verifications).toMatchObject({
      inventory: { available: true, objects: 2, bytes: 275 },
      references: {
        databaseFields: 2,
        managedFields: 1,
        managedObjects: 1,
        externalFields: 1,
        missingObjects: 0
      },
      orphaned: {
        objects: 1,
        bytes: 75,
        eligibleObjects: 1,
        eligibleBytes: 75
      },
      cleanup: {
        status: 'NEVER_RUN'
      }
    });
    expect(result.namespaces['fulfillment-evidence']).toMatchObject({
      inventory: { available: true, objects: 1, bytes: 300 },
      references: {
        databaseFields: 1,
        managedFields: 1,
        managedObjects: 1,
        missingObjects: 0
      },
      orphaned: {
        objects: 0,
        bytes: 0,
        eligibleObjects: 0,
        eligibleBytes: 0
      }
    });
    expect(result.alerts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: OPERATIONAL_ALERT_CODES.STORAGE_MISSING_REFERENCES,
          namespace: 'listings',
          count: 1
        }),
        expect.objectContaining({
          code: OPERATIONAL_ALERT_CODES.STORAGE_ELIGIBLE_ORPHANS,
          namespace: 'listings',
          count: 1
        }),
        expect.objectContaining({
          code: OPERATIONAL_ALERT_CODES.STORAGE_ELIGIBLE_ORPHANS,
          namespace: 'verifications',
          count: 1
        })
      ])
    );

    const serialized = JSON.stringify(result);
    expect(serialized).not.toContain('storage://');
    expect(serialized).not.toContain('listing-main.webp');
    expect(serialized).not.toContain('private-document.pdf');
    expect(serialized).not.toContain('should-never-be-serialized.webp');
    expect(database.assetMedia.findMany).toHaveBeenCalledWith({
      select: { storageUrl: true, thumbnailStorageUrl: true }
    });
    expect(database.verificationRequest.findMany).toHaveBeenCalledWith({
      select: { documentUrl: true, attachments: { select: { documentUrl: true } } }
    });
    expect(database.fulfillmentEvidence.findMany).toHaveBeenCalledWith({
      select: { storageUrl: true }
    });
  });

  it('returns healthy when every managed reference exists and no orphan remains', async () => {
    const listingImage = storedObject('listings', 'listing.webp', 120, 72);
    const verificationDocument = storedObject('verifications', 'document.pdf', 240, 72);
    const verificationAttachment = storedObject('verifications', 'support.pdf', 120, 72);
    const fulfillmentDocument = storedObject('fulfillment-evidence', 'proof.pdf', 180, 72);
    const storage = createStorage({
      inventories: {
        listings: [listingImage],
        verifications: [verificationDocument, verificationAttachment],
        'fulfillment-evidence': [fulfillmentDocument]
      }
    });
    const database = createDatabase({
      media: [{ storageUrl: listingImage.storageUrl, thumbnailStorageUrl: null }],
      fulfillmentEvidence: [{ storageUrl: fulfillmentDocument.storageUrl }],
      verificationRequests: [
        {
          documentUrl: verificationDocument.storageUrl,
          attachments: [{ documentUrl: verificationAttachment.storageUrl }]
        }
      ]
    });

    const result = await storageDiagnosticsService.getDiagnostics({
      now,
      storage,
      database,
      listingCleanupStatus: neverRunCleanup,
      verificationCleanupStatus: neverRunCleanup
    });

    expect(result.status).toBe(OPERATIONAL_HEALTH_STATUSES.HEALTHY);
    expect(result.alerts).toEqual([]);
    expect(result.totals).toMatchObject({
      storedObjects: 4,
      missingReferences: 0,
      orphanObjects: 0,
      eligibleOrphanObjects: 0
    });
  });

  it('uses the latest persisted cleanup run after runtime state is reset', async () => {
    const persistedRun = {
      id: '11111111-1111-4111-8111-111111111111',
      namespace: 'LISTINGS',
      mode: 'DELETE',
      trigger: 'SCHEDULED',
      status: 'SUCCEEDED',
      actorId: null,
      minimumAgeHours: 24,
      batchSize: 100,
      cutoff: new Date('2026-08-02T12:00:00.000Z'),
      scanned: 4,
      eligible: 2,
      orphaned: 1,
      planned: 1,
      attempted: 1,
      deleted: 1,
      alreadyMissing: 0,
      failed: 0,
      deferred: 0,
      failureCode: null,
      startedAt: new Date('2026-08-03T11:00:00.000Z'),
      completedAt: new Date('2026-08-03T11:00:01.000Z')
    };
    const database = createDatabase({
      cleanupRuns: {
        LISTINGS: persistedRun
      }
    });

    const result = await storageDiagnosticsService.getDiagnostics({
      now,
      storage: createStorage(),
      database,
      listingCleanupStatus: neverRunCleanup,
      verificationCleanupStatus: neverRunCleanup
    });

    expect(result.namespaces.listings.cleanup).toMatchObject({
      status: 'SUCCEEDED',
      currentRunStartedAt: null,
      lastRun: {
        id: persistedRun.id,
        mode: 'DELETE',
        trigger: 'SCHEDULED',
        startedAt: persistedRun.startedAt,
        completedAt: persistedRun.completedAt,
        result: {
          planned: 1,
          deleted: 1
        }
      }
    });
  });

  it('raises an operational alert when the latest persisted cleanup failed', async () => {
    const failedRun = {
      id: '55555555-5555-4555-8555-555555555555',
      namespace: 'VERIFICATIONS',
      mode: 'DELETE',
      trigger: 'SCHEDULED',
      status: 'FAILED',
      actorId: null,
      minimumAgeHours: 24,
      batchSize: 100,
      cutoff: null,
      scanned: null,
      eligible: null,
      orphaned: null,
      planned: null,
      attempted: null,
      deleted: null,
      alreadyMissing: null,
      failed: null,
      deferred: null,
      failureCode: 'STORAGE_IO_ERROR',
      startedAt: new Date('2026-08-03T11:00:00.000Z'),
      completedAt: new Date('2026-08-03T11:00:01.000Z')
    };

    const result = await storageDiagnosticsService.getDiagnostics({
      now,
      storage: createStorage(),
      database: createDatabase({
        cleanupRuns: {
          VERIFICATIONS: failedRun
        }
      }),
      listingCleanupStatus: neverRunCleanup,
      verificationCleanupStatus: neverRunCleanup
    });

    expect(result.status).toBe(OPERATIONAL_HEALTH_STATUSES.CRITICAL);
    expect(result.alerts).toContainEqual(
      expect.objectContaining({
        code: OPERATIONAL_ALERT_CODES.STORAGE_CLEANUP_FAILED,
        namespace: 'verifications',
        count: 1
      })
    );
  });

  it('raises a critical alert for a running cleanup whose lease has expired', async () => {
    const expiredRun = {
      id: '66666666-6666-4666-8666-666666666666',
      namespace: 'LISTINGS',
      mode: 'DELETE',
      trigger: 'SCHEDULED',
      status: 'RUNNING',
      actorId: null,
      workerId: 'private-worker-identity',
      heartbeatAt: new Date('2026-08-03T11:58:00.000Z'),
      leaseExpiresAt: new Date('2026-08-03T11:59:00.000Z'),
      minimumAgeHours: 24,
      batchSize: 100,
      cutoff: null,
      scanned: null,
      eligible: null,
      orphaned: null,
      planned: null,
      attempted: null,
      deleted: null,
      alreadyMissing: null,
      failed: null,
      deferred: null,
      failureCode: null,
      startedAt: new Date('2026-08-03T11:57:00.000Z'),
      completedAt: null
    };

    const result = await storageDiagnosticsService.getDiagnostics({
      now,
      storage: createStorage(),
      database: createDatabase({
        cleanupRuns: {
          LISTINGS: expiredRun
        }
      }),
      listingCleanupStatus: neverRunCleanup,
      verificationCleanupStatus: neverRunCleanup
    });

    expect(result.status).toBe(OPERATIONAL_HEALTH_STATUSES.CRITICAL);
    expect(result.namespaces.listings.cleanup).toMatchObject({
      status: 'RUNNING',
      currentRunStartedAt: expiredRun.startedAt,
      currentRunLeaseExpiresAt: expiredRun.leaseExpiresAt,
      lastRun: null
    });
    expect(result.alerts).toContainEqual(
      expect.objectContaining({
        code: OPERATIONAL_ALERT_CODES.STORAGE_CLEANUP_LEASE_EXPIRED,
        namespace: 'listings',
        count: 1
      })
    );
    expect(JSON.stringify(result)).not.toContain('private-worker-identity');
  });

  it('reports provider and inventory failures without exposing internal error details', async () => {
    const storage = createStorage({
      healthy: false,
      unavailableNamespaces: ['listings', 'verifications']
    });

    const result = await storageDiagnosticsService.getDiagnostics({
      now,
      storage,
      database: createDatabase(),
      listingCleanupStatus: neverRunCleanup,
      verificationCleanupStatus: neverRunCleanup
    });

    expect(result.status).toBe(OPERATIONAL_HEALTH_STATUSES.CRITICAL);
    expect(result.provider).toEqual({
      name: 'local',
      status: 'error',
      reason: 'unavailable'
    });
    expect(result.totals).toMatchObject({
      storedObjects: null,
      storedBytes: null,
      missingReferences: null,
      orphanObjects: null,
      eligibleOrphanObjects: null
    });
    expect(result.alerts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: OPERATIONAL_ALERT_CODES.STORAGE_PROVIDER_UNAVAILABLE }),
        expect.objectContaining({
          code: OPERATIONAL_ALERT_CODES.STORAGE_INVENTORY_UNAVAILABLE,
          namespace: 'listings'
        }),
        expect.objectContaining({
          code: OPERATIONAL_ALERT_CODES.STORAGE_INVENTORY_UNAVAILABLE,
          namespace: 'verifications'
        })
      ])
    );
    expect(JSON.stringify(result)).not.toContain('private inventory failure');
    expect(JSON.stringify(result)).not.toContain('private provider failure');
  });

  it('treats managed URLs from the wrong namespace as critical invalid references', async () => {
    const result = await storageDiagnosticsService.getDiagnostics({
      now,
      storage: createStorage(),
      database: createDatabase({
        media: [
          {
            storageUrl: 'storage://verifications/wrong-namespace.pdf',
            thumbnailStorageUrl: null
          }
        ]
      }),
      listingCleanupStatus: neverRunCleanup,
      verificationCleanupStatus: neverRunCleanup
    });

    expect(result.status).toBe(OPERATIONAL_HEALTH_STATUSES.CRITICAL);
    expect(result.totals.invalidReferences).toBe(1);
    expect(result.alerts).toContainEqual(
      expect.objectContaining({
        code: OPERATIONAL_ALERT_CODES.STORAGE_INVALID_REFERENCES,
        namespace: 'listings',
        count: 1
      })
    );
    expect(JSON.stringify(result)).not.toContain('wrong-namespace.pdf');
  });

  it('rejects an invalid diagnostic timestamp before reading dependencies', async () => {
    const storage = createStorage();
    const database = createDatabase();

    await expect(
      storageDiagnosticsService.getDiagnostics({
        now: new Date('invalid'),
        storage,
        database,
        listingCleanupStatus: neverRunCleanup,
        verificationCleanupStatus: neverRunCleanup
      })
    ).rejects.toThrow('now must be a valid Date');

    expect(storage.checkHealth).not.toHaveBeenCalled();
    expect(storage.listObjects).not.toHaveBeenCalled();
    expect(database.assetMedia.findMany).not.toHaveBeenCalled();
    expect(database.verificationRequest.findMany).not.toHaveBeenCalled();
  });
});
