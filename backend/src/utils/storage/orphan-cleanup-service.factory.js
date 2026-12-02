const env = require('../../config/env');
const prisma = require('../../config/prisma');
const { STORAGE_CLEANUP_MODES, STORAGE_CLEANUP_TRIGGERS } = require('../../constants/storage-cleanup');
const logger = require('../logger');
const { createPeriodicWorker } = require('../periodic-worker');
const objectStorage = require('./object-storage');
const { cleanupOrphanStoredObjects, createOrphanCleanupBoundary } = require('./orphan-cleanup');
const storageCleanupRunService = require('../../modules/storage-cleanup/storage-cleanup-run.service');

/**
 * Builds the cleanup, leased run execution, runtime status and scheduler lifecycle helpers for an
 * orphan object-storage cleanup namespace.
 */
function createOrphanCleanupService({
  namespace,
  storagePrefix,
  startupDelayMs,
  getConfig,
  loadReferencedUrls,
  events
}) {
  async function cleanupOrphans({
    now = new Date(),
    minAgeHours = getConfig().minAgeHours,
    batchSize = getConfig().batchSize,
    dryRun = false,
    beforeDelete,
    storage = objectStorage,
    database = prisma
  } = {}) {
    const boundary = createOrphanCleanupBoundary({ now, minAgeHours, batchSize });
    const [storedObjects, referencedUrls] = await Promise.all([
      storage.listObjects(storagePrefix),
      loadReferencedUrls(database)
    ]);

    return cleanupOrphanStoredObjects({
      storedObjects,
      referencedStorageUrls: referencedUrls,
      cutoff: boundary.cutoff,
      batchSize: boundary.batchSize,
      storage,
      dryRun,
      beforeDelete,
      onDeleteError: async ({ error, object }) => {
        logger.warn(events.objectFailed, {
          storageUrl: object.storageUrl,
          error: logger.serializeError(error)
        });
      }
    });
  }

  async function executeCleanup({
    mode = STORAGE_CLEANUP_MODES.DELETE,
    trigger = STORAGE_CLEANUP_TRIGGERS.SCHEDULED,
    actorId = null,
    now = new Date(),
    minAgeHours = getConfig().minAgeHours,
    batchSize = getConfig().batchSize,
    storage = objectStorage,
    database = prisma,
    clock
  } = {}) {
    return storageCleanupRunService.executeRun({
      namespace,
      mode,
      trigger,
      actorId,
      minimumAgeHours: minAgeHours,
      batchSize,
      now,
      cleanup: ({ dryRun, assertLease }) =>
        cleanupOrphans({
          now,
          minAgeHours,
          batchSize,
          dryRun,
          beforeDelete: assertLease,
          storage,
          database
        }),
      database,
      clock
    });
  }

  const scheduler = createPeriodicWorker({
    isEnabled: () => getConfig().enabled,
    getIntervalMs: () => getConfig().intervalMs,
    intervalConfigName: getConfig().intervalConfigName,
    startupDelayMs,
    errorEvent: events.failed,
    run: async () => {
      const run = await executeCleanup();
      const result = run.result;

      if (env.nodeEnv !== 'test' && (result.deleted > 0 || result.alreadyMissing > 0 || result.failed > 0)) {
        logger.info(events.completed, result);
      }
    }
  });

  function getStatus() {
    return storageCleanupRunService.getRuntimeStatus(namespace);
  }

  return {
    cleanupOrphans,
    executeCleanup,
    getStatus,
    startScheduler: scheduler.start,
    stopScheduler: scheduler.stop
  };
}

module.exports = {
  createOrphanCleanupService
};
