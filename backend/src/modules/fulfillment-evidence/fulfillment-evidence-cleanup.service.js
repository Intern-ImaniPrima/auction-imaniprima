const env = require('../../config/env');
const prisma = require('../../config/prisma');
const {
  STORAGE_CLEANUP_MODES,
  STORAGE_CLEANUP_NAMESPACES,
  STORAGE_CLEANUP_TRIGGERS
} = require('../../constants/storage-cleanup');
const logger = require('../../utils/logger');
const objectStorage = require('../../utils/storage/object-storage');
const {
  cleanupOrphanStoredObjects,
  createOrphanCleanupBoundary
} = require('../../utils/storage/orphan-cleanup');
const storageCleanupRunService = require('../storage-cleanup/storage-cleanup-run.service');

const STARTUP_DELAY_MS = 60_000;

let intervalId = null;
let startupTimeoutId = null;

function assertPositiveNumber(value, name) {
  if (!Number.isFinite(value) || value <= 0) {
    throw new TypeError(`${name} must be a positive number`);
  }
}

function referencedStorageUrls(records) {
  return new Set(records.map((record) => record.storageUrl).filter(Boolean));
}

async function cleanupOrphanFulfillmentEvidence({
  now = new Date(),
  minAgeHours = env.fulfillmentEvidenceOrphanMinAgeHours,
  batchSize = env.fulfillmentEvidenceOrphanCleanupBatchSize,
  dryRun = false,
  beforeDelete,
  storage = objectStorage,
  database = prisma
} = {}) {
  const boundary = createOrphanCleanupBoundary({ now, minAgeHours, batchSize });
  const [storedObjects, evidenceRecords] = await Promise.all([
    storage.listObjects('fulfillment-evidence'),
    database.fulfillmentEvidence.findMany({
      select: {
        storageUrl: true
      }
    })
  ]);

  return cleanupOrphanStoredObjects({
    storedObjects,
    referencedStorageUrls: referencedStorageUrls(evidenceRecords),
    cutoff: boundary.cutoff,
    batchSize: boundary.batchSize,
    storage,
    dryRun,
    beforeDelete,
    onDeleteError: async ({ error, object }) => {
      logger.warn('fulfillment_evidence_orphan_cleanup_object_failed', {
        storageUrl: object.storageUrl,
        error: logger.serializeError(error)
      });
    }
  });
}

async function executeFulfillmentEvidenceCleanup({
  mode = STORAGE_CLEANUP_MODES.DELETE,
  trigger = STORAGE_CLEANUP_TRIGGERS.SCHEDULED,
  actorId = null,
  now = new Date(),
  minAgeHours = env.fulfillmentEvidenceOrphanMinAgeHours,
  batchSize = env.fulfillmentEvidenceOrphanCleanupBatchSize,
  storage = objectStorage,
  database = prisma,
  clock
} = {}) {
  return storageCleanupRunService.executeRun({
    namespace: STORAGE_CLEANUP_NAMESPACES.FULFILLMENT_EVIDENCE,
    mode,
    trigger,
    actorId,
    minimumAgeHours: minAgeHours,
    batchSize,
    now,
    cleanup: ({ dryRun, assertLease }) =>
      cleanupOrphanFulfillmentEvidence({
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

async function runOnce() {
  try {
    const run = await executeFulfillmentEvidenceCleanup();
    const result = run.result;

    if (env.nodeEnv !== 'test' && (result.deleted > 0 || result.alreadyMissing > 0 || result.failed > 0)) {
      logger.info('fulfillment_evidence_orphan_cleanup_completed', result);
    }
  } catch (error) {
    if (error?.statusCode === 409) return;

    if (env.nodeEnv !== 'test') {
      logger.error('fulfillment_evidence_orphan_cleanup_failed', {
        error: logger.serializeError(error)
      });
    }
  }
}

function getFulfillmentEvidenceCleanupStatus() {
  return storageCleanupRunService.getRuntimeStatus(STORAGE_CLEANUP_NAMESPACES.FULFILLMENT_EVIDENCE);
}

function startFulfillmentEvidenceCleanupScheduler() {
  if (!env.fulfillmentEvidenceOrphanCleanupEnabled || env.nodeEnv === 'test' || intervalId) {
    return () => {};
  }

  assertPositiveNumber(
    env.fulfillmentEvidenceOrphanCleanupIntervalMs,
    'fulfillmentEvidenceOrphanCleanupIntervalMs'
  );

  startupTimeoutId = setTimeout(() => {
    startupTimeoutId = null;
    void runOnce();
  }, STARTUP_DELAY_MS);
  startupTimeoutId.unref?.();

  intervalId = setInterval(runOnce, env.fulfillmentEvidenceOrphanCleanupIntervalMs);
  intervalId.unref?.();

  return stopFulfillmentEvidenceCleanupScheduler;
}

function stopFulfillmentEvidenceCleanupScheduler() {
  if (startupTimeoutId) {
    clearTimeout(startupTimeoutId);
    startupTimeoutId = null;
  }

  if (intervalId) {
    clearInterval(intervalId);
    intervalId = null;
  }
}

module.exports = {
  cleanupOrphanFulfillmentEvidence,
  executeFulfillmentEvidenceCleanup,
  getFulfillmentEvidenceCleanupStatus,
  startFulfillmentEvidenceCleanupScheduler,
  stopFulfillmentEvidenceCleanupScheduler
};
