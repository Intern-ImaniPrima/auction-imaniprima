const env = require('../../config/env');
const { STORAGE_CLEANUP_NAMESPACES } = require('../../constants/storage-cleanup');
const { createOrphanCleanupService } = require('../../utils/storage/orphan-cleanup-service.factory');

async function loadReferencedUrls(database) {
  const verificationRequests = await database.verificationRequest.findMany({
    select: {
      documentUrl: true
    }
  });

  return new Set(
    verificationRequests.map((request) => request.documentUrl).filter((documentUrl) => documentUrl)
  );
}

const service = createOrphanCleanupService({
  namespace: STORAGE_CLEANUP_NAMESPACES.VERIFICATIONS,
  storagePrefix: 'verifications',
  startupDelayMs: 45_000,
  getConfig: () => ({
    enabled: env.verificationDocumentOrphanCleanupEnabled,
    intervalMs: env.verificationDocumentOrphanCleanupIntervalMs,
    minAgeHours: env.verificationDocumentOrphanMinAgeHours,
    batchSize: env.verificationDocumentOrphanCleanupBatchSize,
    intervalConfigName: 'verificationDocumentOrphanCleanupIntervalMs'
  }),
  loadReferencedUrls,
  events: {
    objectFailed: 'verification_document_orphan_cleanup_object_failed',
    completed: 'verification_document_orphan_cleanup_completed',
    failed: 'verification_document_orphan_cleanup_failed'
  }
});

module.exports = {
  cleanupOrphanVerificationDocuments: service.cleanupOrphans,
  executeVerificationDocumentCleanup: service.executeCleanup,
  getVerificationDocumentCleanupStatus: service.getStatus,
  startVerificationDocumentCleanupScheduler: service.startScheduler,
  stopVerificationDocumentCleanupScheduler: service.stopScheduler
};
