const env = require('../../config/env');
const { STORAGE_CLEANUP_NAMESPACES } = require('../../constants/storage-cleanup');
const { createOrphanCleanupService } = require('../../utils/storage/orphan-cleanup-service.factory');

async function loadReferencedUrls(database) {
  const mediaRecords = await database.assetMedia.findMany({
    select: {
      storageUrl: true,
      thumbnailStorageUrl: true
    }
  });
  const urls = new Set();

  for (const record of mediaRecords) {
    if (record.storageUrl) {
      urls.add(record.storageUrl);
    }

    if (record.thumbnailStorageUrl) {
      urls.add(record.thumbnailStorageUrl);
    }
  }

  return urls;
}

const service = createOrphanCleanupService({
  namespace: STORAGE_CLEANUP_NAMESPACES.LISTINGS,
  storagePrefix: 'listings',
  startupDelayMs: 30_000,
  getConfig: () => ({
    enabled: env.listingMediaOrphanCleanupEnabled,
    intervalMs: env.listingMediaOrphanCleanupIntervalMs,
    minAgeHours: env.listingMediaOrphanMinAgeHours,
    batchSize: env.listingMediaOrphanCleanupBatchSize,
    intervalConfigName: 'listingMediaOrphanCleanupIntervalMs'
  }),
  loadReferencedUrls,
  events: {
    objectFailed: 'listing_media_orphan_cleanup_object_failed',
    completed: 'listing_media_orphan_cleanup_completed',
    failed: 'listing_media_orphan_cleanup_failed'
  }
});

module.exports = {
  cleanupOrphanListingMedia: service.cleanupOrphans,
  executeListingMediaCleanup: service.executeCleanup,
  getListingMediaCleanupStatus: service.getStatus,
  startListingMediaCleanupScheduler: service.startScheduler,
  stopListingMediaCleanupScheduler: service.stopScheduler
};
