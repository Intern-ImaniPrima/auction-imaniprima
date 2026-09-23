const crypto = require('crypto');

const {
  collectStorageReferences,
  getReferenceTotalsForNamespaces,
  normalizeStorageNamespaces,
  normalizeStorageObjectLimit
} = require('./storage-reference.service');

const CUTOVER_VERIFICATION_STATUSES = Object.freeze({
  BASELINE_CONFLICT: 'BASELINE_CONFLICT',
  CHECKSUM_MISMATCH: 'CHECKSUM_MISMATCH',
  FAILED: 'FAILED',
  INVALID_BASELINE: 'INVALID_BASELINE',
  MISSING: 'MISSING',
  SIZE_MISMATCH: 'SIZE_MISMATCH',
  UNBASELINED: 'UNBASELINED',
  VERIFIED: 'VERIFIED'
});

function checksum(data) {
  return crypto.createHash('sha256').update(data).digest('hex');
}

function normalizeChecksum(value) {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string' || !/^[a-f0-9]{64}$/i.test(value)) return undefined;
  return value.toLowerCase();
}

function checksumBaseline(destinationObject, checkpointEntry) {
  const checkpointChecksum = normalizeChecksum(checkpointEntry?.checksumSha256);
  const metadataChecksum = normalizeChecksum(destinationObject.metadata?.sha256);

  if (checkpointChecksum === undefined || metadataChecksum === undefined) {
    return {
      invalid: true,
      reason: 'Checksum baseline must be a 64-character hexadecimal SHA-256 value'
    };
  }

  if (checkpointChecksum && metadataChecksum && checkpointChecksum !== metadataChecksum) {
    return {
      conflict: true,
      reason: 'Checkpoint checksum differs from destination object metadata'
    };
  }

  return {
    checksumSha256: checkpointChecksum || metadataChecksum || null,
    source:
      checkpointChecksum && metadataChecksum
        ? 'CHECKPOINT_AND_OBJECT_METADATA'
        : checkpointChecksum
          ? 'CHECKPOINT'
          : metadataChecksum
            ? 'OBJECT_METADATA'
            : null
  };
}

function sameTimestamp(left, right) {
  if (!left && !right) return true;
  if (!left || !right) return false;
  return new Date(left).getTime() === new Date(right).getTime();
}

function emitProgress(onProgress, event) {
  try {
    onProgress(event);
  } catch {
    // Progress reporting is informational and must not affect verification.
  }
}

function createResult(reference, status, details = {}) {
  return {
    key: reference.key,
    storageUrl: reference.storageUrl,
    namespace: reference.namespace,
    status,
    sizeBytes: details.sizeBytes ?? null,
    checksumSha256: details.checksumSha256 || null,
    baselineSource: details.baselineSource || null,
    reason: details.reason || null
  };
}

function countStatus(results, status) {
  return results.filter((result) => result.status === status).length;
}

function verificationStatus({ blockingCount, unbaselined, scopeComplete }) {
  if (blockingCount > 0) return 'BLOCKED';
  if (!scopeComplete) return 'PARTIAL_SCOPE';
  if (unbaselined > 0) return 'REVIEW_REQUIRED';
  return 'READY';
}

async function verifyStorageCutover({
  database,
  destinationStorage,
  namespaces,
  limit,
  checkpoint = {},
  onProgress = () => undefined,
  now = () => new Date()
}) {
  const selectedNamespaces = normalizeStorageNamespaces(namespaces);
  const normalizedLimit = normalizeStorageObjectLimit(limit);
  const startedAt = now();

  await destinationStorage.checkHealth();

  const referenceCatalog = await collectStorageReferences(database, destinationStorage);
  const referenceTotals = getReferenceTotalsForNamespaces(referenceCatalog, selectedNamespaces);
  const selectedIssues = referenceCatalog.issues.filter((issue) =>
    selectedNamespaces.includes(issue.namespace)
  );
  const scopedReferences = referenceCatalog.objects.filter((reference) =>
    selectedNamespaces.includes(reference.namespace)
  );
  const selectedReferences = scopedReferences.slice(0, normalizedLimit || scopedReferences.length);
  const results = [];

  for (const [index, reference] of selectedReferences.entries()) {
    emitProgress(onProgress, {
      phase: 'STARTED',
      index: index + 1,
      total: selectedReferences.length,
      key: reference.key
    });

    let result;

    try {
      const destinationObject = await destinationStorage.statObject(reference.storageUrl);

      if (!destinationObject) {
        result = createResult(reference, CUTOVER_VERIFICATION_STATUSES.MISSING, {
          reason: 'Database reference is missing from destination storage'
        });
      } else if (
        reference.expectedSizeBytes !== null &&
        destinationObject.sizeBytes !== reference.expectedSizeBytes
      ) {
        result = createResult(reference, CUTOVER_VERIFICATION_STATUSES.SIZE_MISMATCH, {
          sizeBytes: destinationObject.sizeBytes,
          reason: `Database expects ${reference.expectedSizeBytes} bytes`
        });
      } else {
        const baseline = checksumBaseline(destinationObject, checkpoint[reference.key]);

        if (baseline.invalid) {
          result = createResult(reference, CUTOVER_VERIFICATION_STATUSES.INVALID_BASELINE, {
            sizeBytes: destinationObject.sizeBytes,
            reason: baseline.reason
          });
        } else if (baseline.conflict) {
          result = createResult(reference, CUTOVER_VERIFICATION_STATUSES.BASELINE_CONFLICT, {
            sizeBytes: destinationObject.sizeBytes,
            reason: baseline.reason
          });
        } else {
          const data = await destinationStorage.readObject(reference.storageUrl);
          const destinationAfterRead = await destinationStorage.statObject(reference.storageUrl);

          if (
            !destinationAfterRead ||
            destinationAfterRead.sizeBytes !== destinationObject.sizeBytes ||
            !sameTimestamp(destinationAfterRead.modifiedAt, destinationObject.modifiedAt) ||
            data.length !== destinationObject.sizeBytes
          ) {
            throw new Error('Destination object changed while it was being verified; rerun verification');
          }

          const currentChecksum = checksum(data);

          if (!baseline.checksumSha256) {
            result = createResult(reference, CUTOVER_VERIFICATION_STATUSES.UNBASELINED, {
              sizeBytes: data.length,
              checksumSha256: currentChecksum,
              reason: 'No trusted checksum exists in the checkpoint or destination metadata'
            });
          } else if (currentChecksum !== baseline.checksumSha256) {
            result = createResult(reference, CUTOVER_VERIFICATION_STATUSES.CHECKSUM_MISMATCH, {
              sizeBytes: data.length,
              checksumSha256: currentChecksum,
              baselineSource: baseline.source,
              reason: 'Destination content does not match its trusted checksum'
            });
          } else {
            result = createResult(reference, CUTOVER_VERIFICATION_STATUSES.VERIFIED, {
              sizeBytes: data.length,
              checksumSha256: currentChecksum,
              baselineSource: baseline.source
            });
          }
        }
      }
    } catch (error) {
      result = createResult(reference, CUTOVER_VERIFICATION_STATUSES.FAILED, {
        reason: error?.message || 'Unknown storage cutover verification error'
      });
    }

    results.push(result);
    emitProgress(onProgress, { phase: 'FINISHED', result });
  }

  const verified = countStatus(results, CUTOVER_VERIFICATION_STATUSES.VERIFIED);
  const unbaselined = countStatus(results, CUTOVER_VERIFICATION_STATUSES.UNBASELINED);
  const missing = countStatus(results, CUTOVER_VERIFICATION_STATUSES.MISSING);
  const sizeMismatches = countStatus(results, CUTOVER_VERIFICATION_STATUSES.SIZE_MISMATCH);
  const checksumMismatches = countStatus(results, CUTOVER_VERIFICATION_STATUSES.CHECKSUM_MISMATCH);
  const baselineConflicts = countStatus(results, CUTOVER_VERIFICATION_STATUSES.BASELINE_CONFLICT);
  const invalidBaselines = countStatus(results, CUTOVER_VERIFICATION_STATUSES.INVALID_BASELINE);
  const failed = countStatus(results, CUTOVER_VERIFICATION_STATUSES.FAILED);
  const scopeComplete = selectedReferences.length === scopedReferences.length;
  const blockingCount =
    referenceTotals.invalidReferences +
    missing +
    sizeMismatches +
    checksumMismatches +
    baselineConflicts +
    invalidBaselines +
    failed;
  const totals = {
    ...referenceTotals,
    scopedObjects: scopedReferences.length,
    selectedObjects: selectedReferences.length,
    remainingObjects: scopedReferences.length - selectedReferences.length,
    verified,
    unbaselined,
    missing,
    sizeMismatches,
    checksumMismatches,
    baselineConflicts,
    invalidBaselines,
    failed,
    bytesVerified: results
      .filter((result) => result.status === CUTOVER_VERIFICATION_STATUSES.VERIFIED)
      .reduce((total, result) => total + (result.sizeBytes || 0), 0)
  };
  const status = verificationStatus({ blockingCount, unbaselined, scopeComplete });

  return {
    version: 1,
    mode: 'CUTOVER_VERIFY',
    status,
    ready: status === 'READY',
    startedAt: startedAt.toISOString(),
    completedAt: now().toISOString(),
    destinationProvider: destinationStorage.providerName,
    options: {
      namespaces: selectedNamespaces,
      limit: normalizedLimit
    },
    scopeComplete,
    totals,
    issues: selectedIssues,
    objects: results
  };
}

module.exports = {
  CUTOVER_VERIFICATION_STATUSES,
  checksum,
  verifyStorageCutover
};
