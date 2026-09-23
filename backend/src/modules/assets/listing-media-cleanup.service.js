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

const STARTUP_DELAY_MS = 30_000;

let intervalId = null;
let startupTimeoutId = null;

function assertPositiveNumber(value, name) {
  if (!Number.isFinite(value) || value <= 0) {
    throw new TypeError(`${name} must be a positive number`);
  }
}

function referencedStorageUrls(mediaRecords) {
  const references = new Set();

  for (const media of mediaRecords) {
    if (media.storageUrl) references.add(media.storageUrl);
    if (media.thumbnailStorageUrl) references.add(media.thumbnailStorageUrl);
  }

  return references;
}

async function cleanupOrphanListingMedia({
  now = new Date(),
  minAgeHours = env.listingMediaOrphanMinAgeHours,
  batchSize = env.listingMediaOrphanCleanupBatchSize,
  dryRun = false,
  beforeDelete,
  storage = objectStorage,
  database = prisma
} = {}) {
  const boundary = createOrphanCleanupBoundary({ now, minAgeHours, batchSize });

  const [storedObjects, mediaRecords] = await Promise.all([
    storage.listObjects('listings'),
    database.assetMedia.findMany({
      select: {
        storageUrl: true,
        thumbnailStorageUrl: true
      }
    })
  ]);

  return cleanupOrphanStoredObjects({
    storedObjects,
    referencedStorageUrls: referencedStorageUrls(mediaRecords),
    cutoff: boundary.cutoff,
    batchSize: boundary.batchSize,
    storage,
    dryRun,
    beforeDelete,
    onDeleteError: async ({ error, object }) => {
      logger.warn('listing_media_orphan_cleanup_object_failed', {
        storageUrl: object.storageUrl,
        error: logger.serializeError(error)
      });
    }
  });
}

async function executeListingMediaCleanup({
  mode = STORAGE_CLEANUP_MODES.DELETE,
  trigger = STORAGE_CLEANUP_TRIGGERS.SCHEDULED,
  actorId = null,
  now = new Date(),
  minAgeHours = env.listingMediaOrphanMinAgeHours,
  batchSize = env.listingMediaOrphanCleanupBatchSize,
  storage = objectStorage,
  database = prisma,
  clock
} = {}) {
  return storageCleanupRunService.executeRun({
    namespace: STORAGE_CLEANUP_NAMESPACES.LISTINGS,
    mode,
    trigger,
    actorId,
    minimumAgeHours: minAgeHours,
    batchSize,
    now,
    cleanup: ({ dryRun, assertLease }) =>
      cleanupOrphanListingMedia({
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
    const run = await executeListingMediaCleanup();
    const result = run.result;

    if (env.nodeEnv !== 'test' && (result.deleted > 0 || result.alreadyMissing > 0 || result.failed > 0)) {
      logger.info('listing_media_orphan_cleanup_completed', result);
    }
  } catch (error) {
    if (error?.statusCode === 409) return;

    if (env.nodeEnv !== 'test') {
      logger.error('listing_media_orphan_cleanup_failed', {
        error: logger.serializeError(error)
      });
    }
  }
}

function getListingMediaCleanupStatus() {
  return storageCleanupRunService.getRuntimeStatus(STORAGE_CLEANUP_NAMESPACES.LISTINGS);
}

function startListingMediaCleanupScheduler() {
  if (!env.listingMediaOrphanCleanupEnabled || env.nodeEnv === 'test' || intervalId) {
    return () => {};
  }

  assertPositiveNumber(env.listingMediaOrphanCleanupIntervalMs, 'listingMediaOrphanCleanupIntervalMs');

  startupTimeoutId = setTimeout(() => {
    startupTimeoutId = null;
    void runOnce();
  }, STARTUP_DELAY_MS);
  startupTimeoutId.unref?.();

  intervalId = setInterval(runOnce, env.listingMediaOrphanCleanupIntervalMs);
  intervalId.unref?.();

  return stopListingMediaCleanupScheduler;
}

function stopListingMediaCleanupScheduler() {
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
  cleanupOrphanListingMedia,
  executeListingMediaCleanup,
  getListingMediaCleanupStatus,
  startListingMediaCleanupScheduler,
  stopListingMediaCleanupScheduler
};
