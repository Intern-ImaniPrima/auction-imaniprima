const env = require('../../config/env');
const { STORAGE_CLEANUP_NAMESPACES } = require('../../constants/storage-cleanup');
const { createOrphanCleanupService } = require('../../utils/storage/orphan-cleanup-service.factory');

async function loadReferencedUrls(database) {
  const records = await database.fulfillmentEvidence.findMany({
    select: {
      storageUrl: true
    }
  });

  return new Set(records.map((record) => record.storageUrl).filter(Boolean));
}

const service = createOrphanCleanupService({
  namespace: STORAGE_CLEANUP_NAMESPACES.FULFILLMENT_EVIDENCE,
  storagePrefix: 'fulfillment-evidence',
  startupDelayMs: 60_000,
  getConfig: () => ({
    enabled: env.fulfillmentEvidenceOrphanCleanupEnabled,
    intervalMs: env.fulfillmentEvidenceOrphanCleanupIntervalMs,
    minAgeHours: env.fulfillmentEvidenceOrphanMinAgeHours,
    batchSize: env.fulfillmentEvidenceOrphanCleanupBatchSize,
    intervalConfigName: 'fulfillmentEvidenceOrphanCleanupIntervalMs'
  }),
  loadReferencedUrls,
  events: {
    objectFailed: 'fulfillment_evidence_orphan_cleanup_object_failed',
    completed: 'fulfillment_evidence_orphan_cleanup_completed',
    failed: 'fulfillment_evidence_orphan_cleanup_failed'
  }
});

module.exports = {
  cleanupOrphanFulfillmentEvidence: service.cleanupOrphans,
  executeFulfillmentEvidenceCleanup: service.executeCleanup,
  getFulfillmentEvidenceCleanupStatus: service.getStatus,
  startFulfillmentEvidenceCleanupScheduler: service.startScheduler,
  stopFulfillmentEvidenceCleanupScheduler: service.stopScheduler
};
