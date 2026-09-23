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

const STARTUP_DELAY_MS = 45_000;

let intervalId = null;
let startupTimeoutId = null;

function assertPositiveNumber(value, name) {
  if (!Number.isFinite(value) || value <= 0) {
    throw new TypeError(`${name} must be a positive number`);
  }
}

function referencedStorageUrls(verificationRequests) {
  return new Set(
    verificationRequests.map((request) => request.documentUrl).filter((documentUrl) => documentUrl)
  );
}

async function cleanupOrphanVerificationDocuments({
  now = new Date(),
  minAgeHours = env.verificationDocumentOrphanMinAgeHours,
  batchSize = env.verificationDocumentOrphanCleanupBatchSize,
  dryRun = false,
  beforeDelete,
  storage = objectStorage,
  database = prisma
} = {}) {
  const boundary = createOrphanCleanupBoundary({ now, minAgeHours, batchSize });
  const [storedObjects, verificationRequests] = await Promise.all([
    storage.listObjects('verifications'),
    database.verificationRequest.findMany({
      select: {
        documentUrl: true
      }
    })
  ]);

  return cleanupOrphanStoredObjects({
    storedObjects,
    referencedStorageUrls: referencedStorageUrls(verificationRequests),
    cutoff: boundary.cutoff,
    batchSize: boundary.batchSize,
    storage,
    dryRun,
    beforeDelete,
    onDeleteError: async ({ error, object }) => {
      logger.warn('verification_document_orphan_cleanup_object_failed', {
        storageUrl: object.storageUrl,
        error: logger.serializeError(error)
      });
    }
  });
}

async function executeVerificationDocumentCleanup({
  mode = STORAGE_CLEANUP_MODES.DELETE,
  trigger = STORAGE_CLEANUP_TRIGGERS.SCHEDULED,
  actorId = null,
  now = new Date(),
  minAgeHours = env.verificationDocumentOrphanMinAgeHours,
  batchSize = env.verificationDocumentOrphanCleanupBatchSize,
  storage = objectStorage,
  database = prisma,
  clock
} = {}) {
  return storageCleanupRunService.executeRun({
    namespace: STORAGE_CLEANUP_NAMESPACES.VERIFICATIONS,
    mode,
    trigger,
    actorId,
    minimumAgeHours: minAgeHours,
    batchSize,
    now,
    cleanup: ({ dryRun, assertLease }) =>
      cleanupOrphanVerificationDocuments({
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
    const run = await executeVerificationDocumentCleanup();
    const result = run.result;

    if (env.nodeEnv !== 'test' && (result.deleted > 0 || result.alreadyMissing > 0 || result.failed > 0)) {
      logger.info('verification_document_orphan_cleanup_completed', result);
    }
  } catch (error) {
    if (error?.statusCode === 409) return;

    if (env.nodeEnv !== 'test') {
      logger.error('verification_document_orphan_cleanup_failed', {
        error: logger.serializeError(error)
      });
    }
  }
}

function getVerificationDocumentCleanupStatus() {
  return storageCleanupRunService.getRuntimeStatus(STORAGE_CLEANUP_NAMESPACES.VERIFICATIONS);
}

function startVerificationDocumentCleanupScheduler() {
  if (!env.verificationDocumentOrphanCleanupEnabled || env.nodeEnv === 'test' || intervalId) {
    return () => {};
  }

  assertPositiveNumber(
    env.verificationDocumentOrphanCleanupIntervalMs,
    'verificationDocumentOrphanCleanupIntervalMs'
  );

  startupTimeoutId = setTimeout(() => {
    startupTimeoutId = null;
    void runOnce();
  }, STARTUP_DELAY_MS);
  startupTimeoutId.unref?.();

  intervalId = setInterval(runOnce, env.verificationDocumentOrphanCleanupIntervalMs);
  intervalId.unref?.();

  return stopVerificationDocumentCleanupScheduler;
}

function stopVerificationDocumentCleanupScheduler() {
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
  cleanupOrphanVerificationDocuments,
  executeVerificationDocumentCleanup,
  getVerificationDocumentCleanupStatus,
  startVerificationDocumentCleanupScheduler,
  stopVerificationDocumentCleanupScheduler
};
