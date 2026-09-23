const crypto = require('crypto');

const {
  collectStorageReferences,
  getReferenceTotalsForNamespaces,
  normalizeStorageNamespaces,
  normalizeStorageObjectLimit
} = require('./storage-reference.service');

const MIGRATION_STATUSES = Object.freeze({
  ALREADY_PRESENT: 'ALREADY_PRESENT',
  CONFLICT: 'CONFLICT',
  DESTINATION_ONLY: 'DESTINATION_ONLY',
  DESTINATION_SIZE_MISMATCH: 'DESTINATION_SIZE_MISMATCH',
  FAILED: 'FAILED',
  MIGRATED: 'MIGRATED',
  MISSING_SOURCE: 'MISSING_SOURCE',
  PLANNED: 'PLANNED',
  PLANNED_OVERWRITE: 'PLANNED_OVERWRITE',
  RESUMED: 'RESUMED',
  SOURCE_SIZE_MISMATCH: 'SOURCE_SIZE_MISMATCH'
});

function checksum(data) {
  return crypto.createHash('sha256').update(data).digest('hex');
}

function serializeError(error) {
  return {
    name: error?.name || 'Error',
    message: error?.message || 'Unknown storage migration error'
  };
}

function sameTimestamp(left, right) {
  if (!left || !right) return false;
  return new Date(left).getTime() === new Date(right).getTime();
}

function canResume(reference, sourceObject, destinationObject, checkpointEntry) {
  if (!checkpointEntry || !sourceObject || !destinationObject) return false;

  return (
    checkpointEntry.checksumSha256 &&
    checkpointEntry.sizeBytes === sourceObject.sizeBytes &&
    sameTimestamp(checkpointEntry.sourceModifiedAt, sourceObject.modifiedAt) &&
    destinationObject.sizeBytes === sourceObject.sizeBytes &&
    destinationObject.metadata?.sha256 === checkpointEntry.checksumSha256 &&
    checkpointEntry.storageUrl === reference.storageUrl
  );
}

async function inventoryByNamespace(storage, namespaces) {
  const entries = await Promise.all(namespaces.map((namespace) => storage.listObjects(namespace)));
  return entries.flat();
}

async function destinationChecksum(destinationStorage, reference) {
  return checksum(await destinationStorage.readObject(reference.storageUrl));
}

function createResult(reference, status, details = {}) {
  return {
    key: reference.key,
    storageUrl: reference.storageUrl,
    namespace: reference.namespace,
    status,
    sizeBytes: details.sizeBytes ?? null,
    checksumSha256: details.checksumSha256 || null,
    reason: details.reason || null
  };
}

async function verifyDestination(destinationStorage, reference, sourceChecksum, sourceSize) {
  const destinationObject = await destinationStorage.statObject(reference.storageUrl);

  if (!destinationObject || destinationObject.sizeBytes !== sourceSize) {
    return { matches: false, destinationObject };
  }

  const currentChecksum = await destinationChecksum(destinationStorage, reference);
  return {
    matches: currentChecksum === sourceChecksum,
    destinationObject,
    checksumSha256: currentChecksum
  };
}

function checkpointPayload(reference, sourceObject, result, now) {
  return {
    storageUrl: reference.storageUrl,
    status: result.status,
    sizeBytes: result.sizeBytes,
    checksumSha256: result.checksumSha256,
    sourceModifiedAt: sourceObject?.modifiedAt?.toISOString?.() || null,
    verifiedAt: now().toISOString()
  };
}

function reportStatus({ dryRun, blockingCount }) {
  if (dryRun) return blockingCount > 0 ? 'BLOCKED' : 'READY';
  return blockingCount > 0 ? 'PARTIAL' : 'COMPLETED';
}

function emitProgress(onProgress, event) {
  try {
    onProgress(event);
  } catch {
    // Progress reporting must not change migration outcomes.
  }
}

function buildTotals(results, referenceTotals, sourceObjects, sourceOrphanKeys, selectedCount) {
  const count = (status) => results.filter((result) => result.status === status).length;

  return {
    ...referenceTotals,
    sourceObjects: sourceObjects.length,
    sourceOrphans: sourceOrphanKeys.length,
    selectedObjects: selectedCount,
    planned: count(MIGRATION_STATUSES.PLANNED) + count(MIGRATION_STATUSES.PLANNED_OVERWRITE),
    migrated: count(MIGRATION_STATUSES.MIGRATED),
    alreadyPresent: count(MIGRATION_STATUSES.ALREADY_PRESENT) + count(MIGRATION_STATUSES.RESUMED),
    destinationOnly: count(MIGRATION_STATUSES.DESTINATION_ONLY),
    destinationSizeMismatches: count(MIGRATION_STATUSES.DESTINATION_SIZE_MISMATCH),
    missingSource: count(MIGRATION_STATUSES.MISSING_SOURCE),
    conflicts: count(MIGRATION_STATUSES.CONFLICT),
    sourceSizeMismatches: count(MIGRATION_STATUSES.SOURCE_SIZE_MISMATCH),
    failed: count(MIGRATION_STATUSES.FAILED),
    bytesPlanned: results
      .filter((result) =>
        [MIGRATION_STATUSES.PLANNED, MIGRATION_STATUSES.PLANNED_OVERWRITE].includes(result.status)
      )
      .reduce((total, result) => total + (result.sizeBytes || 0), 0),
    bytesMigrated: results
      .filter((result) => result.status === MIGRATION_STATUSES.MIGRATED)
      .reduce((total, result) => total + (result.sizeBytes || 0), 0)
  };
}

async function migrateStorage({
  database,
  sourceStorage,
  destinationStorage,
  dryRun = true,
  overwrite = false,
  namespaces,
  limit,
  checkpoint = {},
  onCheckpoint = async () => undefined,
  onProgress = () => undefined,
  now = () => new Date()
}) {
  if (sourceStorage.providerName === destinationStorage.providerName) {
    throw new TypeError('Source and destination storage providers must be different');
  }

  const selectedNamespaces = normalizeStorageNamespaces(namespaces);
  const normalizedLimit = normalizeStorageObjectLimit(limit);
  const startedAt = now();
  await Promise.all([sourceStorage.checkHealth(), destinationStorage.checkHealth()]);
  const referenceCatalog = await collectStorageReferences(database, sourceStorage);
  const referenceTotals = getReferenceTotalsForNamespaces(referenceCatalog, selectedNamespaces);
  const selectedIssues = referenceCatalog.issues.filter((issue) =>
    selectedNamespaces.includes(issue.namespace)
  );
  const filteredReferences = referenceCatalog.objects.filter((reference) =>
    selectedNamespaces.includes(reference.namespace)
  );
  const selectedReferences = filteredReferences.slice(0, normalizedLimit || filteredReferences.length);
  const sourceObjects = await inventoryByNamespace(sourceStorage, selectedNamespaces);
  const sourceByUrl = new Map(sourceObjects.map((object) => [object.storageUrl, object]));
  const referencedUrls = new Set(filteredReferences.map((reference) => reference.storageUrl));
  const sourceOrphanKeys = sourceObjects
    .filter((object) => !referencedUrls.has(object.storageUrl))
    .map((object) => object.key);
  const results = [];

  for (const [index, reference] of selectedReferences.entries()) {
    emitProgress(onProgress, {
      phase: 'STARTED',
      index: index + 1,
      total: selectedReferences.length,
      key: reference.key
    });

    try {
      const sourceObject = sourceByUrl.get(reference.storageUrl) || null;
      const destinationObject = await destinationStorage.statObject(reference.storageUrl);

      if (!sourceObject) {
        let result;

        if (!destinationObject) {
          result = createResult(reference, MIGRATION_STATUSES.MISSING_SOURCE, {
            reason: 'Referenced object does not exist in source or destination storage'
          });
        } else if (
          reference.expectedSizeBytes !== null &&
          destinationObject.sizeBytes !== reference.expectedSizeBytes
        ) {
          result = createResult(reference, MIGRATION_STATUSES.DESTINATION_SIZE_MISMATCH, {
            sizeBytes: destinationObject.sizeBytes,
            reason: `Database expects ${reference.expectedSizeBytes} bytes`
          });
        } else {
          result = createResult(reference, MIGRATION_STATUSES.DESTINATION_ONLY, {
            sizeBytes: destinationObject.sizeBytes,
            checksumSha256: await destinationChecksum(destinationStorage, reference)
          });
        }

        results.push(result);
        emitProgress(onProgress, { phase: 'FINISHED', result });
        continue;
      }

      if (reference.expectedSizeBytes !== null && sourceObject.sizeBytes !== reference.expectedSizeBytes) {
        const result = createResult(reference, MIGRATION_STATUSES.SOURCE_SIZE_MISMATCH, {
          sizeBytes: sourceObject.sizeBytes,
          reason: `Database expects ${reference.expectedSizeBytes} bytes`
        });
        results.push(result);
        emitProgress(onProgress, { phase: 'FINISHED', result });
        continue;
      }

      if (canResume(reference, sourceObject, destinationObject, checkpoint[reference.key])) {
        const result = createResult(reference, MIGRATION_STATUSES.RESUMED, {
          sizeBytes: sourceObject.sizeBytes,
          checksumSha256: checkpoint[reference.key].checksumSha256
        });
        results.push(result);
        emitProgress(onProgress, { phase: 'FINISHED', result });
        continue;
      }

      const sourceData = await sourceStorage.readObject(reference.storageUrl);
      const sourceAfterRead = await sourceStorage.statObject(reference.storageUrl);

      if (
        !sourceAfterRead ||
        sourceAfterRead.sizeBytes !== sourceObject.sizeBytes ||
        !sameTimestamp(sourceAfterRead.modifiedAt, sourceObject.modifiedAt) ||
        sourceData.length !== sourceObject.sizeBytes
      ) {
        throw new Error('Source object changed while it was being read; rerun the migration');
      }

      const sourceChecksum = checksum(sourceData);

      if (destinationObject) {
        const currentChecksum = await destinationChecksum(destinationStorage, reference);

        if (destinationObject.sizeBytes === sourceData.length && currentChecksum === sourceChecksum) {
          const result = createResult(reference, MIGRATION_STATUSES.ALREADY_PRESENT, {
            sizeBytes: sourceData.length,
            checksumSha256: sourceChecksum
          });
          if (!dryRun) {
            await onCheckpoint(reference.key, checkpointPayload(reference, sourceObject, result, now));
          }

          results.push(result);
          emitProgress(onProgress, { phase: 'FINISHED', result });
          continue;
        }

        if (!overwrite) {
          const result = createResult(reference, MIGRATION_STATUSES.CONFLICT, {
            sizeBytes: sourceData.length,
            checksumSha256: sourceChecksum,
            reason: 'Destination object exists with different content; rerun with --overwrite'
          });
          results.push(result);
          emitProgress(onProgress, { phase: 'FINISHED', result });
          continue;
        }
      }

      if (dryRun) {
        const result = createResult(
          reference,
          destinationObject ? MIGRATION_STATUSES.PLANNED_OVERWRITE : MIGRATION_STATUSES.PLANNED,
          {
            sizeBytes: sourceData.length,
            checksumSha256: sourceChecksum
          }
        );
        results.push(result);
        emitProgress(onProgress, { phase: 'FINISHED', result });
        continue;
      }

      await destinationStorage.putObject(reference.key, sourceData, {
        contentType: reference.contentType,
        cacheControl: reference.cacheControl,
        metadata: {
          sha256: sourceChecksum,
          'migration-source': sourceStorage.providerName
        }
      });
      const verification = await verifyDestination(
        destinationStorage,
        reference,
        sourceChecksum,
        sourceData.length
      );

      if (!verification.matches) {
        throw new Error('Destination checksum verification failed after upload');
      }

      const result = createResult(reference, MIGRATION_STATUSES.MIGRATED, {
        sizeBytes: sourceData.length,
        checksumSha256: sourceChecksum
      });
      await onCheckpoint(reference.key, checkpointPayload(reference, sourceObject, result, now));
      results.push(result);
      emitProgress(onProgress, { phase: 'FINISHED', result });
    } catch (error) {
      const result = createResult(reference, MIGRATION_STATUSES.FAILED, {
        reason: error.message
      });
      results.push(result);
      emitProgress(onProgress, { phase: 'FINISHED', result, error: serializeError(error) });
    }
  }

  const totals = buildTotals(
    results,
    referenceTotals,
    sourceObjects,
    sourceOrphanKeys,
    selectedReferences.length
  );
  const blockingCount =
    totals.invalidReferences +
    totals.missingSource +
    totals.conflicts +
    totals.sourceSizeMismatches +
    totals.destinationSizeMismatches +
    totals.failed;

  return {
    version: 1,
    mode: dryRun ? 'DRY_RUN' : 'APPLY',
    status: reportStatus({ dryRun, blockingCount }),
    startedAt: startedAt.toISOString(),
    completedAt: now().toISOString(),
    sourceProvider: sourceStorage.providerName,
    destinationProvider: destinationStorage.providerName,
    options: {
      namespaces: selectedNamespaces,
      overwrite,
      limit: normalizedLimit
    },
    totals,
    sourceOrphanKeys,
    issues: selectedIssues,
    objects: results
  };
}

module.exports = {
  MIGRATION_STATUSES,
  checksum,
  migrateStorage
};
