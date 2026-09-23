jest.mock('../../../utils/logger', () => ({
  error: jest.fn(),
  info: jest.fn(),
  serializeError: jest.fn((error) => ({ message: error.message })),
  warn: jest.fn()
}));

const logger = require('../../../utils/logger');
const {
  cleanupOrphanListingMedia,
  getListingMediaCleanupStatus
} = require('../listing-media-cleanup.service');

const now = new Date('2026-08-03T12:00:00.000Z');

function hoursAgo(hours) {
  return new Date(now.getTime() - hours * 60 * 60 * 1000);
}

function storedObject(name, ageHours) {
  return {
    key: `listings/${name}`,
    storageUrl: `storage://listings/${name}`,
    sizeBytes: 100,
    modifiedAt: hoursAgo(ageHours)
  };
}

function createDependencies({ objects = [], media = [], deleteResults = [] } = {}) {
  const storage = {
    listObjects: jest.fn().mockResolvedValue(objects),
    deleteObject: jest.fn()
  };
  const database = {
    assetMedia: {
      findMany: jest.fn().mockResolvedValue(media)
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

describe('Listing media orphan cleanup service', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('reports that the scheduler has not run when the process has just started', () => {
    expect(getListingMediaCleanupStatus()).toEqual({
      status: 'NEVER_RUN',
      currentRunStartedAt: null,
      currentRunLeaseExpiresAt: null,
      lastRun: null
    });
  });

  it('deletes only old unreferenced objects and protects recent uploads from races', async () => {
    const referencedMain = storedObject('referenced.webp', 72);
    const referencedThumbnail = storedObject('referenced-thumb.webp', 72);
    const oldOrphan = storedObject('old-orphan.webp', 48);
    const recentOrphan = storedObject('recent-upload.webp', 2);
    const dependencies = createDependencies({
      objects: [referencedMain, referencedThumbnail, oldOrphan, recentOrphan],
      media: [
        {
          storageUrl: referencedMain.storageUrl,
          thumbnailStorageUrl: referencedThumbnail.storageUrl
        }
      ]
    });

    const result = await cleanupOrphanListingMedia({
      now,
      minAgeHours: 24,
      batchSize: 10,
      ...dependencies
    });

    expect(dependencies.storage.listObjects).toHaveBeenCalledWith('listings');
    expect(dependencies.database.assetMedia.findMany).toHaveBeenCalledWith({
      select: {
        storageUrl: true,
        thumbnailStorageUrl: true
      }
    });
    expect(dependencies.storage.deleteObject).toHaveBeenCalledTimes(1);
    expect(dependencies.storage.deleteObject).toHaveBeenCalledWith(oldOrphan.storageUrl);
    expect(result).toMatchObject({
      scanned: 4,
      eligible: 3,
      orphaned: 1,
      attempted: 1,
      deleted: 1,
      alreadyMissing: 0,
      failed: 0,
      deferred: 0
    });
  });

  it('deletes the oldest orphan files first and respects the batch limit', async () => {
    const oldest = storedObject('oldest.webp', 96);
    const middle = storedObject('middle.webp', 72);
    const newest = storedObject('newest.webp', 48);
    const dependencies = createDependencies({
      objects: [newest, oldest, middle]
    });

    const result = await cleanupOrphanListingMedia({
      now,
      minAgeHours: 24,
      batchSize: 2,
      ...dependencies
    });

    expect(dependencies.storage.deleteObject).toHaveBeenNthCalledWith(1, oldest.storageUrl);
    expect(dependencies.storage.deleteObject).toHaveBeenNthCalledWith(2, middle.storageUrl);
    expect(result).toMatchObject({
      orphaned: 3,
      attempted: 2,
      deleted: 2,
      deferred: 1
    });
  });

  it('plans a dry run without deleting any stored object', async () => {
    const orphaned = storedObject('dry-run-orphan.webp', 72);
    const dependencies = createDependencies({ objects: [orphaned] });

    const result = await cleanupOrphanListingMedia({
      now,
      minAgeHours: 24,
      batchSize: 10,
      dryRun: true,
      ...dependencies
    });

    expect(dependencies.storage.deleteObject).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      scanned: 1,
      eligible: 1,
      orphaned: 1,
      planned: 1,
      attempted: 0,
      deleted: 0,
      failed: 0,
      deferred: 0
    });
  });

  it('stops the deletion batch when the lease guard rejects ownership', async () => {
    const first = storedObject('first-orphan.webp', 96);
    const second = storedObject('second-orphan.webp', 72);
    const dependencies = createDependencies({ objects: [first, second] });
    const leaseError = Object.assign(new Error('lease ownership lost'), {
      code: 'STORAGE_CLEANUP_LEASE_LOST'
    });
    const beforeDelete = jest.fn().mockRejectedValue(leaseError);

    await expect(
      cleanupOrphanListingMedia({
        now,
        minAgeHours: 24,
        batchSize: 10,
        beforeDelete,
        ...dependencies
      })
    ).rejects.toBe(leaseError);

    expect(beforeDelete).toHaveBeenCalledTimes(1);
    expect(dependencies.storage.deleteObject).not.toHaveBeenCalled();
  });

  it('continues cleanup after a deletion failure and counts already missing objects', async () => {
    const failedObject = storedObject('failed.webp', 96);
    const missingObject = storedObject('missing.webp', 72);
    const deletedObject = storedObject('deleted.webp', 48);
    const dependencies = createDependencies({
      objects: [failedObject, missingObject, deletedObject],
      deleteResults: [new Error('storage unavailable'), { deleted: false }, { deleted: true }]
    });

    const result = await cleanupOrphanListingMedia({
      now,
      minAgeHours: 24,
      batchSize: 3,
      ...dependencies
    });

    expect(dependencies.storage.deleteObject).toHaveBeenCalledTimes(3);
    expect(result).toMatchObject({
      attempted: 3,
      deleted: 1,
      alreadyMissing: 1,
      failed: 1
    });
    expect(logger.warn).toHaveBeenCalledWith(
      'listing_media_orphan_cleanup_object_failed',
      expect.objectContaining({
        storageUrl: failedObject.storageUrl,
        error: { message: 'storage unavailable' }
      })
    );
  });

  it('rejects invalid cleanup boundaries before accessing storage or the database', async () => {
    const dependencies = createDependencies();

    await expect(cleanupOrphanListingMedia({ now: new Date('invalid'), ...dependencies })).rejects.toThrow(
      'now must be a valid Date'
    );
    await expect(cleanupOrphanListingMedia({ now, minAgeHours: 0, ...dependencies })).rejects.toThrow(
      'minAgeHours must be a positive number'
    );
    await expect(cleanupOrphanListingMedia({ now, batchSize: 10_001, ...dependencies })).rejects.toThrow(
      'batchSize must be an integer between 1 and 10000'
    );

    expect(dependencies.storage.listObjects).not.toHaveBeenCalled();
    expect(dependencies.database.assetMedia.findMany).not.toHaveBeenCalled();
  });
});
