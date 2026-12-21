const MANAGED_STORAGE_NAMESPACES = Object.freeze(['fulfillment-evidence', 'listings', 'verifications']);

function normalizeStorageNamespaces(namespaces) {
  const selected = namespaces?.length ? [...new Set(namespaces)] : [...MANAGED_STORAGE_NAMESPACES];

  for (const namespace of selected) {
    if (!MANAGED_STORAGE_NAMESPACES.includes(namespace)) {
      throw new TypeError(`Unsupported storage migration namespace: ${namespace}`);
    }
  }

  return selected.sort();
}

function normalizeStorageObjectLimit(limit) {
  if (limit === undefined || limit === null) return null;

  if (!Number.isInteger(limit) || limit < 1 || limit > 100_000) {
    throw new TypeError('Storage migration limit must be an integer between 1 and 100000');
  }

  return limit;
}

function getReferenceTotalsForNamespaces(referenceCatalog, namespaces) {
  const totalKeys = [
    'databaseFields',
    'managedReferences',
    'uniqueManagedObjects',
    'externalReferences',
    'invalidReferences'
  ];

  return Object.fromEntries(
    totalKeys.map((key) => [
      key,
      namespaces.reduce(
        (total, namespace) => total + (referenceCatalog.totalsByNamespace[namespace]?.[key] || 0),
        0
      )
    ])
  );
}

function referenceDescriptor({
  storageUrl,
  namespace,
  referenceType,
  referenceId,
  field,
  contentType,
  expectedSizeBytes,
  cacheControl
}) {
  return {
    storageUrl,
    namespace,
    contentType: contentType || null,
    expectedSizeBytes: Number.isInteger(expectedSizeBytes) ? expectedSizeBytes : null,
    cacheControl,
    reference: {
      type: referenceType,
      id: referenceId,
      field
    }
  };
}

function isExternalReference(value) {
  return typeof value === 'string' && !value.startsWith('storage://');
}

function addReference(state, descriptor, storage) {
  state.databaseFields += 1;
  state.totalsByNamespace[descriptor.namespace].databaseFields += 1;

  if (isExternalReference(descriptor.storageUrl)) {
    state.externalReferences += 1;
    state.totalsByNamespace[descriptor.namespace].externalReferences += 1;
    state.issues.push({
      code: 'EXTERNAL_REFERENCE',
      namespace: descriptor.namespace,
      storageUrl: descriptor.storageUrl,
      reference: descriptor.reference
    });
    return;
  }

  let key;

  try {
    key = storage.objectKeyFromUrl(descriptor.storageUrl);
  } catch (error) {
    state.invalidReferences += 1;
    state.totalsByNamespace[descriptor.namespace].invalidReferences += 1;
    state.issues.push({
      code: 'INVALID_STORAGE_URL',
      namespace: descriptor.namespace,
      storageUrl: descriptor.storageUrl,
      reference: descriptor.reference,
      reason: error.message
    });
    return;
  }

  if (!key.startsWith(`${descriptor.namespace}/`)) {
    state.invalidReferences += 1;
    state.totalsByNamespace[descriptor.namespace].invalidReferences += 1;
    state.issues.push({
      code: 'NAMESPACE_MISMATCH',
      namespace: descriptor.namespace,
      storageUrl: descriptor.storageUrl,
      reference: descriptor.reference,
      expectedNamespace: descriptor.namespace
    });
    return;
  }

  state.managedReferences += 1;
  state.totalsByNamespace[descriptor.namespace].managedReferences += 1;
  const existing = state.objectsByKey.get(key);

  if (!existing) {
    state.objectsByKey.set(key, {
      key,
      storageUrl: descriptor.storageUrl,
      namespace: descriptor.namespace,
      contentType: descriptor.contentType,
      expectedSizeBytes: descriptor.expectedSizeBytes,
      cacheControl: descriptor.cacheControl,
      references: [descriptor.reference]
    });
    return;
  }

  const sizeConflict =
    existing.expectedSizeBytes !== null &&
    descriptor.expectedSizeBytes !== null &&
    existing.expectedSizeBytes !== descriptor.expectedSizeBytes;
  const contentTypeConflict =
    existing.contentType && descriptor.contentType && existing.contentType !== descriptor.contentType;

  if (sizeConflict || contentTypeConflict) {
    state.invalidReferences += 1;
    state.totalsByNamespace[descriptor.namespace].invalidReferences += 1;
    state.conflictingKeys.add(key);
    state.issues.push({
      code: 'CONFLICTING_REFERENCE_METADATA',
      namespace: descriptor.namespace,
      storageUrl: descriptor.storageUrl,
      reference: descriptor.reference
    });
    return;
  }

  existing.expectedSizeBytes ??= descriptor.expectedSizeBytes;
  existing.contentType ||= descriptor.contentType;
  existing.references.push(descriptor.reference);
}

async function collectStorageReferences(database, storage) {
  const [mediaRecords, verificationRecords, evidenceRecords] = await Promise.all([
    database.assetMedia.findMany({
      select: {
        id: true,
        storageUrl: true,
        thumbnailStorageUrl: true,
        mimeType: true,
        sizeBytes: true,
        thumbnailSizeBytes: true
      }
    }),
    database.verificationRequest.findMany({
      select: {
        id: true,
        documentUrl: true,
        documentMimeType: true,
        documentSizeBytes: true,
        attachments: {
          select: { id: true, documentUrl: true, documentMimeType: true, documentSizeBytes: true }
        }
      }
    }),
    database.fulfillmentEvidence.findMany({
      select: {
        id: true,
        storageUrl: true,
        mimeType: true,
        sizeBytes: true
      }
    })
  ]);
  const state = {
    databaseFields: 0,
    managedReferences: 0,
    externalReferences: 0,
    invalidReferences: 0,
    objectsByKey: new Map(),
    conflictingKeys: new Set(),
    totalsByNamespace: Object.fromEntries(
      MANAGED_STORAGE_NAMESPACES.map((namespace) => [
        namespace,
        {
          databaseFields: 0,
          managedReferences: 0,
          uniqueManagedObjects: 0,
          externalReferences: 0,
          invalidReferences: 0
        }
      ])
    ),
    issues: []
  };

  for (const media of mediaRecords) {
    addReference(
      state,
      referenceDescriptor({
        storageUrl: media.storageUrl,
        namespace: 'listings',
        referenceType: 'ASSET_MEDIA',
        referenceId: media.id,
        field: 'storageUrl',
        contentType: media.mimeType,
        expectedSizeBytes: media.sizeBytes,
        cacheControl: 'public, max-age=86400, immutable'
      }),
      storage
    );

    if (media.thumbnailStorageUrl) {
      addReference(
        state,
        referenceDescriptor({
          storageUrl: media.thumbnailStorageUrl,
          namespace: 'listings',
          referenceType: 'ASSET_MEDIA',
          referenceId: media.id,
          field: 'thumbnailStorageUrl',
          contentType: media.mimeType,
          expectedSizeBytes: media.thumbnailSizeBytes,
          cacheControl: 'public, max-age=86400, immutable'
        }),
        storage
      );
    }
  }

  const verificationDocuments = verificationRecords.flatMap(({ attachments, ...request }) => [
    { request, type: 'VERIFICATION_REQUEST' },
    ...(attachments || []).map((attachment) => ({ request: attachment, type: 'VERIFICATION_ATTACHMENT' }))
  ]);
  for (const { request, type } of verificationDocuments) {
    addReference(
      state,
      referenceDescriptor({
        storageUrl: request.documentUrl,
        namespace: 'verifications',
        referenceType: type,
        referenceId: request.id,
        field: 'documentUrl',
        contentType: request.documentMimeType,
        expectedSizeBytes: request.documentSizeBytes,
        cacheControl: 'private, no-store'
      }),
      storage
    );
  }

  for (const evidence of evidenceRecords) {
    addReference(
      state,
      referenceDescriptor({
        storageUrl: evidence.storageUrl,
        namespace: 'fulfillment-evidence',
        referenceType: 'FULFILLMENT_EVIDENCE',
        referenceId: evidence.id,
        field: 'storageUrl',
        contentType: evidence.mimeType,
        expectedSizeBytes: evidence.sizeBytes,
        cacheControl: 'private, no-store'
      }),
      storage
    );
  }

  for (const key of state.conflictingKeys) {
    state.objectsByKey.delete(key);
  }

  for (const object of state.objectsByKey.values()) {
    state.totalsByNamespace[object.namespace].uniqueManagedObjects += 1;
  }

  return {
    objects: [...state.objectsByKey.values()].sort((left, right) => left.key.localeCompare(right.key)),
    namespaces: MANAGED_STORAGE_NAMESPACES,
    totals: {
      databaseFields: state.databaseFields,
      managedReferences: state.managedReferences,
      uniqueManagedObjects: state.objectsByKey.size,
      externalReferences: state.externalReferences,
      invalidReferences: state.invalidReferences
    },
    totalsByNamespace: state.totalsByNamespace,
    issues: state.issues
  };
}

module.exports = {
  MANAGED_STORAGE_NAMESPACES,
  collectStorageReferences,
  getReferenceTotalsForNamespaces,
  normalizeStorageNamespaces,
  normalizeStorageObjectLimit
};
