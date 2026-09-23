jest.mock('../../../utils/logger', () => ({
  error: jest.fn(),
  info: jest.fn(),
  serializeError: jest.fn((error) => ({ message: error.message })),
  warn: jest.fn()
}));

const logger = require('../../../utils/logger');
const {
  cleanupOrphanFulfillmentEvidence,
  getFulfillmentEvidenceCleanupStatus
} = require('../fulfillment-evidence-cleanup.service');

const now = new Date('2026-08-12T12:00:00.000Z');

function storedEvidence(name, ageHours) {
  return {
    key: `fulfillment-evidence/${name}`,
    storageUrl: `storage://fulfillment-evidence/${name}`,
    sizeBytes: 120,
    modifiedAt: new Date(now.getTime() - ageHours * 60 * 60 * 1000)
  };
}

function createDependencies({ objects = [], records = [], deleteResults = [] } = {}) {
  const storage = {
    listObjects: jest.fn().mockResolvedValue(objects),
    deleteObject: jest.fn()
  };
  const database = {
    fulfillmentEvidence: {
      findMany: jest.fn().mockResolvedValue(records)
    }
  };

  for (const result of deleteResults) {
    if (result instanceof Error) {
      storage.deleteObject.mockRejectedValueOnce(result);
    } else {
      storage.deleteObject.mockResolvedValueOnce(result ?? { deleted: true });
    }
  }

  storage.deleteObject.mockResolvedValue({ deleted: true });
  return { storage, database };
}

describe('Fulfillment evidence orphan cleanup service', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('reports that the scheduler has not run when the process has just started', () => {
    expect(getFulfillmentEvidenceCleanupStatus()).toEqual({
      status: 'NEVER_RUN',
      currentRunStartedAt: null,
      currentRunLeaseExpiresAt: null,
      lastRun: null
    });
  });

  it('deletes only old evidence files without a database reference', async () => {
    const referenced = storedEvidence('referenced.pdf', 72);
    const orphaned = storedEvidence('orphaned.webp', 48);
    const recent = storedEvidence('recent.jpg', 2);
    const dependencies = createDependencies({
      objects: [referenced, orphaned, recent],
      records: [{ storageUrl: referenced.storageUrl }]
    });

    const result = await cleanupOrphanFulfillmentEvidence({
      now,
      minAgeHours: 24,
      batchSize: 10,
      ...dependencies
    });

    expect(dependencies.storage.listObjects).toHaveBeenCalledWith('fulfillment-evidence');
    expect(dependencies.database.fulfillmentEvidence.findMany).toHaveBeenCalledWith({
      select: { storageUrl: true }
    });
    expect(dependencies.storage.deleteObject).toHaveBeenCalledTimes(1);
    expect(dependencies.storage.deleteObject).toHaveBeenCalledWith(orphaned.storageUrl);
    expect(result).toMatchObject({
      scanned: 3,
      eligible: 2,
      orphaned: 1,
      attempted: 1,
      deleted: 1,
      failed: 0
    });
  });

  it('supports a dry run without deleting eligible orphan files', async () => {
    const orphaned = storedEvidence('orphaned.pdf', 48);
    const dependencies = createDependencies({ objects: [orphaned] });

    const result = await cleanupOrphanFulfillmentEvidence({
      now,
      minAgeHours: 24,
      batchSize: 10,
      dryRun: true,
      ...dependencies
    });

    expect(dependencies.storage.deleteObject).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      orphaned: 1,
      planned: 1,
      attempted: 0,
      deleted: 0
    });
  });

  it('continues after a storage failure and records the failed object', async () => {
    const failed = storedEvidence('failed.pdf', 72);
    const deleted = storedEvidence('deleted.pdf', 48);
    const dependencies = createDependencies({
      objects: [failed, deleted],
      deleteResults: [new Error('storage unavailable'), { deleted: true }]
    });

    const result = await cleanupOrphanFulfillmentEvidence({
      now,
      minAgeHours: 24,
      batchSize: 10,
      ...dependencies
    });

    expect(result).toMatchObject({ attempted: 2, deleted: 1, failed: 1 });
    expect(logger.warn).toHaveBeenCalledWith(
      'fulfillment_evidence_orphan_cleanup_object_failed',
      expect.objectContaining({
        storageUrl: failed.storageUrl,
        error: { message: 'storage unavailable' }
      })
    );
  });

  it('validates retention boundaries before reading storage or PostgreSQL', async () => {
    const dependencies = createDependencies();

    await expect(cleanupOrphanFulfillmentEvidence({ now, minAgeHours: 0, ...dependencies })).rejects.toThrow(
      'minAgeHours must be a positive number'
    );
    await expect(cleanupOrphanFulfillmentEvidence({ now, batchSize: 0, ...dependencies })).rejects.toThrow(
      'batchSize must be an integer between 1 and 10000'
    );

    expect(dependencies.storage.listObjects).not.toHaveBeenCalled();
    expect(dependencies.database.fulfillmentEvidence.findMany).not.toHaveBeenCalled();
  });
});
