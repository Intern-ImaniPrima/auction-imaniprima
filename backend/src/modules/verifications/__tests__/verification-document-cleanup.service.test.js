jest.mock('../../../utils/logger', () => ({
  error: jest.fn(),
  info: jest.fn(),
  serializeError: jest.fn((error) => ({ message: error.message })),
  warn: jest.fn()
}));

const logger = require('../../../utils/logger');
const {
  cleanupOrphanVerificationDocuments,
  getVerificationDocumentCleanupStatus
} = require('../verification-document-cleanup.service');

const now = new Date('2026-08-03T12:00:00.000Z');

function storedDocument(name, ageHours) {
  return {
    key: `verifications/${name}`,
    storageUrl: `storage://verifications/${name}`,
    sizeBytes: 100,
    modifiedAt: new Date(now.getTime() - ageHours * 60 * 60 * 1000)
  };
}

function createDependencies({ objects = [], requests = [], deleteResults = [] } = {}) {
  const storage = {
    listObjects: jest.fn().mockResolvedValue(objects),
    deleteObject: jest.fn()
  };
  const database = {
    verificationRequest: {
      findMany: jest.fn().mockResolvedValue(requests)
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

describe('Verification document orphan cleanup service', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('reports that the scheduler has not run when the process has just started', () => {
    expect(getVerificationDocumentCleanupStatus()).toEqual({
      status: 'NEVER_RUN',
      currentRunStartedAt: null,
      currentRunLeaseExpiresAt: null,
      lastRun: null
    });
  });

  it('deletes only old documents without a verification request reference', async () => {
    const referenced = storedDocument('referenced.pdf', 72);
    const attachment = storedDocument('supporting.pdf', 72);
    const orphaned = storedDocument('orphaned.pdf', 48);
    const recent = storedDocument('recent.pdf', 2);
    const dependencies = createDependencies({
      objects: [referenced, attachment, orphaned, recent],
      requests: [
        { documentUrl: referenced.storageUrl, attachments: [{ documentUrl: attachment.storageUrl }] }
      ]
    });

    const result = await cleanupOrphanVerificationDocuments({
      now,
      minAgeHours: 24,
      batchSize: 10,
      ...dependencies
    });

    expect(dependencies.storage.listObjects).toHaveBeenCalledWith('verifications');
    expect(dependencies.database.verificationRequest.findMany).toHaveBeenCalledWith({
      select: {
        documentUrl: true,
        attachments: { select: { documentUrl: true } }
      }
    });
    expect(dependencies.storage.deleteObject).toHaveBeenCalledTimes(1);
    expect(dependencies.storage.deleteObject).toHaveBeenCalledWith(orphaned.storageUrl);
    expect(result).toMatchObject({
      scanned: 4,
      eligible: 3,
      orphaned: 1,
      attempted: 1,
      deleted: 1,
      failed: 0
    });
  });

  it('continues after a storage failure and reports the affected document', async () => {
    const failed = storedDocument('failed.pdf', 72);
    const deleted = storedDocument('deleted.pdf', 48);
    const dependencies = createDependencies({
      objects: [failed, deleted],
      deleteResults: [new Error('storage unavailable'), { deleted: true }]
    });

    const result = await cleanupOrphanVerificationDocuments({
      now,
      minAgeHours: 24,
      batchSize: 10,
      ...dependencies
    });

    expect(result).toMatchObject({
      attempted: 2,
      deleted: 1,
      failed: 1
    });
    expect(logger.warn).toHaveBeenCalledWith(
      'verification_document_orphan_cleanup_object_failed',
      expect.objectContaining({
        storageUrl: failed.storageUrl,
        error: { message: 'storage unavailable' }
      })
    );
  });

  it('validates cleanup boundaries before reading storage or PostgreSQL', async () => {
    const dependencies = createDependencies();

    await expect(
      cleanupOrphanVerificationDocuments({ now, minAgeHours: 0, ...dependencies })
    ).rejects.toThrow('minAgeHours must be a positive number');
    await expect(cleanupOrphanVerificationDocuments({ now, batchSize: 0, ...dependencies })).rejects.toThrow(
      'batchSize must be an integer between 1 and 10000'
    );

    expect(dependencies.storage.listObjects).not.toHaveBeenCalled();
    expect(dependencies.database.verificationRequest.findMany).not.toHaveBeenCalled();
  });
});
