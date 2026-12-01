const env = require('../../config/env');
const { IDEMPOTENCY_OPERATIONS } = require('../../constants/idempotency');
const {
  STORAGE_CLEANUP_LIMITS,
  STORAGE_CLEANUP_MODES,
  STORAGE_CLEANUP_NAMESPACES,
  STORAGE_CLEANUP_TRIGGERS
} = require('../../constants/storage-cleanup');
const HttpError = require('../../utils/http-error');
const logger = require('../../utils/logger');
const { executeListingMediaCleanup } = require('../assets/listing-media-cleanup.service');
const {
  executeFulfillmentEvidenceCleanup
} = require('../fulfillment-evidence/fulfillment-evidence-cleanup.service');
const idempotencyService = require('../idempotency/idempotency.service');
const storageCleanupRunService = require('../storage-cleanup/storage-cleanup-run.service');
const {
  executeVerificationDocumentCleanup
} = require('../verifications/verification-document-cleanup.service');

function namespaceConfiguration(namespace) {
  if (namespace === STORAGE_CLEANUP_NAMESPACES.FULFILLMENT_EVIDENCE) {
    return {
      execute: executeFulfillmentEvidenceCleanup,
      minimumAgeHours: env.fulfillmentEvidenceOrphanMinAgeHours,
      batchSize: env.fulfillmentEvidenceOrphanCleanupBatchSize
    };
  }

  if (namespace === STORAGE_CLEANUP_NAMESPACES.LISTINGS) {
    return {
      execute: executeListingMediaCleanup,
      minimumAgeHours: env.listingMediaOrphanMinAgeHours,
      batchSize: env.listingMediaOrphanCleanupBatchSize
    };
  }

  if (namespace === STORAGE_CLEANUP_NAMESPACES.VERIFICATIONS) {
    return {
      execute: executeVerificationDocumentCleanup,
      minimumAgeHours: env.verificationDocumentOrphanMinAgeHours,
      batchSize: env.verificationDocumentOrphanCleanupBatchSize
    };
  }

  throw new HttpError(400, 'Unsupported storage cleanup namespace');
}

function resolveOptions(payload) {
  const configuration = namespaceConfiguration(payload.namespace);
  const minimumAgeHours =
    payload.minimumAgeHours ??
    Math.max(STORAGE_CLEANUP_LIMITS.MANUAL_MINIMUM_AGE_HOURS, configuration.minimumAgeHours);
  const batchSize =
    payload.batchSize ?? Math.min(STORAGE_CLEANUP_LIMITS.MANUAL_MAXIMUM_BATCH_SIZE, configuration.batchSize);

  if (
    !Number.isFinite(minimumAgeHours) ||
    minimumAgeHours < STORAGE_CLEANUP_LIMITS.MANUAL_MINIMUM_AGE_HOURS ||
    minimumAgeHours > STORAGE_CLEANUP_LIMITS.MAXIMUM_AGE_HOURS
  ) {
    throw new HttpError(400, 'Manual cleanup minimum age is outside the allowed range');
  }

  if (
    !Number.isInteger(batchSize) ||
    batchSize <= 0 ||
    batchSize > STORAGE_CLEANUP_LIMITS.MANUAL_MAXIMUM_BATCH_SIZE
  ) {
    throw new HttpError(400, 'Manual cleanup batch size is outside the allowed range');
  }

  return {
    execute: configuration.execute,
    namespace: payload.namespace,
    minimumAgeHours,
    batchSize
  };
}

async function executeForAdmin(auth, payload, mode) {
  const options = resolveOptions(payload);

  return options.execute({
    mode,
    trigger: STORAGE_CLEANUP_TRIGGERS.ADMIN,
    actorId: auth.userId,
    minAgeHours: options.minimumAgeHours,
    batchSize: options.batchSize
  });
}

async function dryRun(auth, payload) {
  return executeForAdmin(auth, payload, STORAGE_CLEANUP_MODES.DRY_RUN);
}

async function cleanup(auth, payload, idempotencyKey) {
  const options = resolveOptions(payload);
  const normalizedPayload = {
    namespace: options.namespace,
    minimumAgeHours: options.minimumAgeHours,
    batchSize: options.batchSize
  };
  const claim = await idempotencyService.claim({
    userId: auth.userId,
    operation: IDEMPOTENCY_OPERATIONS.STORAGE_CLEANUP,
    key: idempotencyKey,
    payload: normalizedPayload
  });

  if (claim.replayed) {
    return claim;
  }

  let data;
  try {
    data = await options.execute({
      mode: STORAGE_CLEANUP_MODES.DELETE,
      trigger: STORAGE_CLEANUP_TRIGGERS.ADMIN,
      actorId: auth.userId,
      minAgeHours: options.minimumAgeHours,
      batchSize: options.batchSize
    });
  } catch (error) {
    // The cleanup runner has stopped/released its lease before rejecting. A retry rechecks
    // orphan references and age limits; it never replays an unchecked list of deletions.
    try {
      await idempotencyService.releaseClaim(claim.recordId);
    } catch {
      logger.warn('storage_cleanup_claim_release_failed', { recordId: claim.recordId });
    }
    throw error;
  }
  // If response persistence fails after success, retain the claim: do not run deletions twice.
  await idempotencyService.complete(claim.recordId, data);

  return {
    data,
    replayed: false
  };
}

async function listRuns(query) {
  return storageCleanupRunService.listRuns(query);
}

module.exports = {
  cleanup,
  dryRun,
  listRuns,
  resolveOptions
};
