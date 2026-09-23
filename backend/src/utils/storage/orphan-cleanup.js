const HOUR_IN_MS = 60 * 60 * 1000;

function createOrphanCleanupBoundary({ now, minAgeHours, batchSize }) {
  if (!(now instanceof Date) || Number.isNaN(now.getTime())) {
    throw new TypeError('now must be a valid Date');
  }

  if (!Number.isFinite(minAgeHours) || minAgeHours <= 0) {
    throw new TypeError('minAgeHours must be a positive number');
  }

  if (!Number.isInteger(batchSize) || batchSize <= 0 || batchSize > 10_000) {
    throw new TypeError('batchSize must be an integer between 1 and 10000');
  }

  return {
    batchSize,
    cutoff: new Date(now.getTime() - minAgeHours * HOUR_IN_MS)
  };
}

async function cleanupOrphanStoredObjects({
  storedObjects,
  referencedStorageUrls,
  cutoff,
  batchSize,
  storage,
  dryRun = false,
  beforeDelete = async () => {},
  onDeleteError = async () => {}
}) {
  if (!Array.isArray(storedObjects)) {
    throw new TypeError('storedObjects must be an array');
  }

  if (!(referencedStorageUrls instanceof Set)) {
    throw new TypeError('referencedStorageUrls must be a Set');
  }

  if (!(cutoff instanceof Date) || Number.isNaN(cutoff.getTime())) {
    throw new TypeError('cutoff must be a valid Date');
  }

  if (!Number.isInteger(batchSize) || batchSize <= 0 || batchSize > 10_000) {
    throw new TypeError('batchSize must be an integer between 1 and 10000');
  }

  if (!storage || typeof storage.deleteObject !== 'function') {
    throw new TypeError('storage.deleteObject must be a function');
  }

  if (typeof dryRun !== 'boolean') {
    throw new TypeError('dryRun must be a boolean');
  }

  if (typeof beforeDelete !== 'function') {
    throw new TypeError('beforeDelete must be a function');
  }

  const eligibleObjects = storedObjects
    .filter(
      (object) =>
        object.modifiedAt instanceof Date &&
        !Number.isNaN(object.modifiedAt.getTime()) &&
        object.modifiedAt < cutoff
    )
    .sort(
      (left, right) =>
        left.modifiedAt.getTime() - right.modifiedAt.getTime() || left.key.localeCompare(right.key)
    );
  const orphanedObjects = eligibleObjects.filter((object) => !referencedStorageUrls.has(object.storageUrl));
  const deletionBatch = orphanedObjects.slice(0, batchSize);

  let deleted = 0;
  let alreadyMissing = 0;
  let failed = 0;

  if (!dryRun) {
    for (const object of deletionBatch) {
      await beforeDelete({ object });

      try {
        const result = await storage.deleteObject(object.storageUrl);

        if (result?.deleted === false) {
          alreadyMissing += 1;
        } else {
          deleted += 1;
        }
      } catch (error) {
        failed += 1;
        await onDeleteError({ error, object });
      }
    }
  }

  return {
    scanned: storedObjects.length,
    eligible: eligibleObjects.length,
    orphaned: orphanedObjects.length,
    planned: deletionBatch.length,
    attempted: dryRun ? 0 : deletionBatch.length,
    deleted,
    alreadyMissing,
    failed,
    deferred: Math.max(0, orphanedObjects.length - deletionBatch.length),
    cutoff
  };
}

module.exports = {
  cleanupOrphanStoredObjects,
  createOrphanCleanupBoundary
};
