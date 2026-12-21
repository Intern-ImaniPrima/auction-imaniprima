const env = require('../../config/env');
const prisma = require('../../config/prisma');
const {
  OPERATIONAL_ALERT_CODES,
  OPERATIONAL_ALERT_SEVERITIES,
  OPERATIONAL_HEALTH_STATUSES
} = require('../../constants/admin-dashboard');
const { STORAGE_CLEANUP_NAMESPACES } = require('../../constants/storage-cleanup');
const objectStorage = require('../../utils/storage/object-storage');
const { getListingMediaCleanupStatus } = require('../assets/listing-media-cleanup.service');
const {
  getFulfillmentEvidenceCleanupStatus
} = require('../fulfillment-evidence/fulfillment-evidence-cleanup.service');
const storageCleanupRunService = require('../storage-cleanup/storage-cleanup-run.service');
const {
  getVerificationDocumentCleanupStatus
} = require('../verifications/verification-document-cleanup.service');
const {
  verificationDocumentReferenceSelect,
  verificationDocumentUrls
} = require('../verifications/verification-document-references');

function positiveNumberOrDefault(value, fallback) {
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

function sumOrNull(values) {
  return values.every((value) => Number.isFinite(value))
    ? values.reduce((total, value) => total + value, 0)
    : null;
}

async function getStorageHealth(storage) {
  try {
    await storage.checkHealth();
    return { status: 'ok' };
  } catch {
    return {
      status: 'error',
      reason: 'unavailable'
    };
  }
}

async function getNamespaceInventory(storage, namespace) {
  try {
    return {
      available: true,
      objects: await storage.listObjects(namespace)
    };
  } catch {
    return {
      available: false,
      objects: []
    };
  }
}

function classifyReferences(values, namespace, storage) {
  const managedStorageUrls = new Set();
  let managedFields = 0;
  let externalFields = 0;
  let invalidFields = 0;

  for (const value of values) {
    if (typeof value !== 'string' || !value.trim()) {
      invalidFields += 1;
      continue;
    }

    if (!value.startsWith('storage://')) {
      externalFields += 1;
      continue;
    }

    try {
      const key = storage.objectKeyFromUrl(value);

      if (!key.startsWith(`${namespace}/`)) {
        invalidFields += 1;
        continue;
      }

      managedFields += 1;
      managedStorageUrls.add(storage.toStorageUrl(key));
    } catch {
      invalidFields += 1;
    }
  }

  return {
    databaseFields: values.length,
    managedFields,
    managedObjects: managedStorageUrls.size,
    duplicateManagedFields: managedFields - managedStorageUrls.size,
    externalFields,
    invalidFields,
    managedStorageUrls
  };
}

function serializeCleanupStatus(snapshot) {
  const result = snapshot?.lastRun?.result;

  return {
    status: snapshot?.status || 'UNKNOWN',
    currentRunStartedAt: snapshot?.currentRunStartedAt || null,
    currentRunLeaseExpiresAt: snapshot?.currentRunLeaseExpiresAt || null,
    lastRun: snapshot?.lastRun
      ? {
          id: snapshot.lastRun.id || null,
          mode: snapshot.lastRun.mode || null,
          trigger: snapshot.lastRun.trigger || null,
          status: snapshot.lastRun.status,
          startedAt: snapshot.lastRun.startedAt,
          completedAt: snapshot.lastRun.completedAt,
          failureCode: snapshot.lastRun.failureCode || null,
          result: result
            ? {
                scanned: result.scanned,
                eligible: result.eligible,
                orphaned: result.orphaned,
                planned: result.planned,
                attempted: result.attempted,
                deleted: result.deleted,
                alreadyMissing: result.alreadyMissing,
                failed: result.failed,
                deferred: result.deferred,
                cutoff: result.cutoff
              }
            : null
        }
      : null
  };
}

function inspectNamespace({
  namespace,
  inventory,
  referenceValues,
  minimumAgeHours,
  now,
  storage,
  cleanupStatus
}) {
  const references = classifyReferences(referenceValues, namespace, storage);
  const cutoff = new Date(now.getTime() - minimumAgeHours * 60 * 60 * 1000);

  if (!inventory.available) {
    return {
      namespace,
      minimumOrphanAgeHours: minimumAgeHours,
      inventory: {
        available: false,
        objects: null,
        bytes: null
      },
      references: {
        databaseFields: references.databaseFields,
        managedFields: references.managedFields,
        managedObjects: references.managedObjects,
        duplicateManagedFields: references.duplicateManagedFields,
        externalFields: references.externalFields,
        invalidFields: references.invalidFields,
        missingObjects: null
      },
      orphaned: {
        objects: null,
        bytes: null,
        eligibleObjects: null,
        eligibleBytes: null
      },
      cleanup: serializeCleanupStatus(cleanupStatus)
    };
  }

  const storedStorageUrls = new Set(inventory.objects.map((object) => object.storageUrl));
  const missingObjects = Array.from(references.managedStorageUrls).filter(
    (storageUrl) => !storedStorageUrls.has(storageUrl)
  ).length;
  const orphanedObjects = inventory.objects.filter(
    (object) => !references.managedStorageUrls.has(object.storageUrl)
  );
  const eligibleOrphans = orphanedObjects.filter(
    (object) =>
      object.modifiedAt instanceof Date &&
      !Number.isNaN(object.modifiedAt.getTime()) &&
      object.modifiedAt < cutoff
  );

  return {
    namespace,
    minimumOrphanAgeHours: minimumAgeHours,
    inventory: {
      available: true,
      objects: inventory.objects.length,
      bytes: inventory.objects.reduce((total, object) => total + object.sizeBytes, 0)
    },
    references: {
      databaseFields: references.databaseFields,
      managedFields: references.managedFields,
      managedObjects: references.managedObjects,
      duplicateManagedFields: references.duplicateManagedFields,
      externalFields: references.externalFields,
      invalidFields: references.invalidFields,
      missingObjects
    },
    orphaned: {
      objects: orphanedObjects.length,
      bytes: orphanedObjects.reduce((total, object) => total + object.sizeBytes, 0),
      eligibleObjects: eligibleOrphans.length,
      eligibleBytes: eligibleOrphans.reduce((total, object) => total + object.sizeBytes, 0)
    },
    cleanup: serializeCleanupStatus(cleanupStatus)
  };
}

function buildAlerts(storageHealth, namespaces, now) {
  const alerts = [];

  if (storageHealth.status !== 'ok') {
    alerts.push({
      code: OPERATIONAL_ALERT_CODES.STORAGE_PROVIDER_UNAVAILABLE,
      severity: OPERATIONAL_ALERT_SEVERITIES.CRITICAL,
      message: 'The configured storage provider is unavailable',
      count: 1
    });
  }

  for (const report of namespaces) {
    if (!report.inventory.available) {
      alerts.push({
        code: OPERATIONAL_ALERT_CODES.STORAGE_INVENTORY_UNAVAILABLE,
        severity: OPERATIONAL_ALERT_SEVERITIES.CRITICAL,
        message: 'Storage inventory could not be read',
        namespace: report.namespace,
        count: 1
      });
    }

    if (report.references.invalidFields > 0) {
      alerts.push({
        code: OPERATIONAL_ALERT_CODES.STORAGE_INVALID_REFERENCES,
        severity: OPERATIONAL_ALERT_SEVERITIES.CRITICAL,
        message: 'Database records contain invalid managed storage references',
        namespace: report.namespace,
        count: report.references.invalidFields
      });
    }

    if (report.references.missingObjects > 0) {
      alerts.push({
        code: OPERATIONAL_ALERT_CODES.STORAGE_MISSING_REFERENCES,
        severity: OPERATIONAL_ALERT_SEVERITIES.CRITICAL,
        message: 'Database records reference storage objects that are missing',
        namespace: report.namespace,
        count: report.references.missingObjects
      });
    }

    if (report.orphaned.eligibleObjects > 0) {
      alerts.push({
        code: OPERATIONAL_ALERT_CODES.STORAGE_ELIGIBLE_ORPHANS,
        severity: OPERATIONAL_ALERT_SEVERITIES.WARNING,
        message: 'Unreferenced storage objects are eligible for scheduled cleanup',
        namespace: report.namespace,
        count: report.orphaned.eligibleObjects
      });
    }

    if (report.cleanup.status === 'FAILED') {
      alerts.push({
        code: OPERATIONAL_ALERT_CODES.STORAGE_CLEANUP_FAILED,
        severity: OPERATIONAL_ALERT_SEVERITIES.CRITICAL,
        message: 'The latest storage cleanup run failed',
        namespace: report.namespace,
        count: 1
      });
    } else if (report.cleanup.status === 'PARTIAL') {
      alerts.push({
        code: OPERATIONAL_ALERT_CODES.STORAGE_CLEANUP_PARTIAL,
        severity: OPERATIONAL_ALERT_SEVERITIES.WARNING,
        message: 'The latest storage cleanup run completed with object deletion failures',
        namespace: report.namespace,
        count: report.cleanup.lastRun?.result?.failed || 1
      });
    }

    const leaseExpiresAt = report.cleanup.currentRunLeaseExpiresAt;
    if (
      report.cleanup.status === 'RUNNING' &&
      leaseExpiresAt instanceof Date &&
      leaseExpiresAt.getTime() <= now.getTime()
    ) {
      alerts.push({
        code: OPERATIONAL_ALERT_CODES.STORAGE_CLEANUP_LEASE_EXPIRED,
        severity: OPERATIONAL_ALERT_SEVERITIES.CRITICAL,
        message: 'A running storage cleanup no longer has a valid lease',
        namespace: report.namespace,
        count: 1
      });
    }
  }

  return alerts;
}

function healthStatus(alerts) {
  if (alerts.some((alert) => alert.severity === OPERATIONAL_ALERT_SEVERITIES.CRITICAL)) {
    return OPERATIONAL_HEALTH_STATUSES.CRITICAL;
  }

  if (alerts.length > 0) {
    return OPERATIONAL_HEALTH_STATUSES.WARNING;
  }

  return OPERATIONAL_HEALTH_STATUSES.HEALTHY;
}

async function getDiagnostics({
  now = new Date(),
  storage = objectStorage,
  database = prisma,
  listingCleanupStatus = getListingMediaCleanupStatus,
  fulfillmentEvidenceCleanupStatus = getFulfillmentEvidenceCleanupStatus,
  verificationCleanupStatus = getVerificationDocumentCleanupStatus,
  cleanupRunHistory = storageCleanupRunService
} = {}) {
  if (!(now instanceof Date) || Number.isNaN(now.getTime())) {
    throw new TypeError('now must be a valid Date');
  }

  const [
    storageHealth,
    fulfillmentEvidenceInventory,
    listingsInventory,
    verificationsInventory,
    fulfillmentEvidenceRecords,
    mediaRecords,
    verificationRequests,
    latestCleanupRuns
  ] = await Promise.all([
    getStorageHealth(storage),
    getNamespaceInventory(storage, 'fulfillment-evidence'),
    getNamespaceInventory(storage, 'listings'),
    getNamespaceInventory(storage, 'verifications'),
    database.fulfillmentEvidence.findMany({
      select: {
        storageUrl: true
      }
    }),
    database.assetMedia.findMany({
      select: {
        storageUrl: true,
        thumbnailStorageUrl: true
      }
    }),
    database.verificationRequest.findMany({ select: verificationDocumentReferenceSelect }),
    cleanupRunHistory.getLatestByNamespaces(
      [
        STORAGE_CLEANUP_NAMESPACES.FULFILLMENT_EVIDENCE,
        STORAGE_CLEANUP_NAMESPACES.LISTINGS,
        STORAGE_CLEANUP_NAMESPACES.VERIFICATIONS
      ],
      database
    )
  ]);
  const fulfillmentEvidenceRunStatus = latestCleanupRuns[STORAGE_CLEANUP_NAMESPACES.FULFILLMENT_EVIDENCE]
    ? cleanupRunHistory.toCleanupStatus(latestCleanupRuns[STORAGE_CLEANUP_NAMESPACES.FULFILLMENT_EVIDENCE])
    : fulfillmentEvidenceCleanupStatus();
  const listingRunStatus = latestCleanupRuns[STORAGE_CLEANUP_NAMESPACES.LISTINGS]
    ? cleanupRunHistory.toCleanupStatus(latestCleanupRuns[STORAGE_CLEANUP_NAMESPACES.LISTINGS])
    : listingCleanupStatus();
  const verificationRunStatus = latestCleanupRuns[STORAGE_CLEANUP_NAMESPACES.VERIFICATIONS]
    ? cleanupRunHistory.toCleanupStatus(latestCleanupRuns[STORAGE_CLEANUP_NAMESPACES.VERIFICATIONS])
    : verificationCleanupStatus();
  const namespaces = [
    inspectNamespace({
      namespace: 'fulfillment-evidence',
      inventory: fulfillmentEvidenceInventory,
      referenceValues: fulfillmentEvidenceRecords.map((record) => record.storageUrl),
      minimumAgeHours: positiveNumberOrDefault(env.fulfillmentEvidenceOrphanMinAgeHours, 24),
      now,
      storage,
      cleanupStatus: fulfillmentEvidenceRunStatus
    }),
    inspectNamespace({
      namespace: 'listings',
      inventory: listingsInventory,
      referenceValues: mediaRecords.flatMap((media) =>
        [media.storageUrl, media.thumbnailStorageUrl].filter(Boolean)
      ),
      minimumAgeHours: positiveNumberOrDefault(env.listingMediaOrphanMinAgeHours, 24),
      now,
      storage,
      cleanupStatus: listingRunStatus
    }),
    inspectNamespace({
      namespace: 'verifications',
      inventory: verificationsInventory,
      referenceValues: verificationRequests.flatMap(verificationDocumentUrls),
      minimumAgeHours: positiveNumberOrDefault(env.verificationDocumentOrphanMinAgeHours, 24),
      now,
      storage,
      cleanupStatus: verificationRunStatus
    })
  ];
  const alerts = buildAlerts(storageHealth, namespaces, now);

  return {
    generatedAt: now,
    provider: {
      name: storage.providerName,
      status: storageHealth.status,
      reason: storageHealth.reason || null
    },
    status: healthStatus(alerts),
    totals: {
      storedObjects: sumOrNull(namespaces.map((report) => report.inventory.objects)),
      storedBytes: sumOrNull(namespaces.map((report) => report.inventory.bytes)),
      managedReferences: namespaces.reduce((total, report) => total + report.references.managedObjects, 0),
      externalReferences: namespaces.reduce((total, report) => total + report.references.externalFields, 0),
      invalidReferences: namespaces.reduce((total, report) => total + report.references.invalidFields, 0),
      missingReferences: sumOrNull(namespaces.map((report) => report.references.missingObjects)),
      orphanObjects: sumOrNull(namespaces.map((report) => report.orphaned.objects)),
      eligibleOrphanObjects: sumOrNull(namespaces.map((report) => report.orphaned.eligibleObjects))
    },
    namespaces: Object.fromEntries(namespaces.map((report) => [report.namespace, report])),
    alerts
  };
}

module.exports = {
  getDiagnostics
};
