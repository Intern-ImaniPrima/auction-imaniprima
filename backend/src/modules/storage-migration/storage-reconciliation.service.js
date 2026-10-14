const { createHash } = require('node:crypto');
const { GetObjectCommand, ListObjectsV2Command } = require('@aws-sdk/client-s3');
const { normalizeObjectKey } = require('../../utils/storage/local-storage.provider');
const { MANAGED_STORAGE_NAMESPACES } = require('./storage-reference.service');

const MAX_OBJECTS = 100_000;
const MAX_OBJECT_BYTES = 256 * 1024 * 1024;
const CONTENT_HEADERS = [
  'ContentType',
  'CacheControl',
  'ContentDisposition',
  'ContentEncoding',
  'ContentLanguage'
];

function managedKey(value) {
  const key = normalizeObjectKey(value);
  if (key !== value || !MANAGED_STORAGE_NAMESPACES.includes(key.split('/')[0])) {
    throw new Error('Object key is outside the managed namespaces.');
  }
  return key;
}

function contentMetadata(response) {
  return {
    ...Object.fromEntries(CONTENT_HEADERS.map((name) => [name, response[name] || null])),
    Metadata: Object.fromEntries(
      Object.entries(response.Metadata || {}).sort(([a], [b]) => a.localeCompare(b))
    )
  };
}

async function hashBody(body) {
  if (!body || typeof body[Symbol.asyncIterator] !== 'function') {
    throw new Error('Object response requires a readable body.');
  }
  const hash = createHash('sha256');
  let sizeBytes = 0;
  try {
    for await (const chunk of body) {
      sizeBytes += chunk.length;
      if (sizeBytes > MAX_OBJECT_BYTES) throw new Error('Object exceeds reconciliation byte limit.');
      hash.update(chunk);
    }
  } finally {
    body.destroy?.();
  }
  return { sizeBytes, sha256: hash.digest('hex') };
}

async function inventory(client, bucket) {
  const objects = [];
  const keys = new Set();
  for (const namespace of MANAGED_STORAGE_NAMESPACES) {
    let token;
    const tokens = new Set();
    do {
      const page = await client.send(
        new ListObjectsV2Command({
          Bucket: bucket,
          Prefix: `${namespace}/`,
          ContinuationToken: token,
          MaxKeys: 1000
        })
      );
      for (const object of page.Contents || []) {
        const key = managedKey(object.Key);
        if (!key.startsWith(`${namespace}/`) || keys.has(key)) throw new Error('Invalid inventory key.');
        const sizeBytes = object.Size;
        if (
          !Number.isSafeInteger(sizeBytes) ||
          sizeBytes < 0 ||
          sizeBytes > MAX_OBJECT_BYTES ||
          !object.ETag
        ) {
          throw new Error('Invalid inventory size or ETag.');
        }
        keys.add(key);
        if (keys.size > MAX_OBJECTS) throw new Error('Object count exceeds reconciliation limit.');
        objects.push({
          key,
          sizeBytes,
          etag: object.ETag,
          modifiedAt: new Date(object.LastModified).toISOString()
        });
      }
      token = page.IsTruncated ? page.NextContinuationToken : undefined;
      if (page.IsTruncated && (!token || tokens.has(token))) throw new Error('Invalid inventory pagination.');
      if (token) tokens.add(token);
    } while (token);
  }
  return objects.sort((a, b) => a.key.localeCompare(b.key));
}

async function readFingerprint(client, bucket, object) {
  // ETags are concurrency guards, not content checksums (multipart/encryption can change them).
  const response = await client.send(
    new GetObjectCommand({ Bucket: bucket, Key: object.key, IfMatch: object.etag })
  );
  const digest = await hashBody(response.Body);
  if (
    digest.sizeBytes !== object.sizeBytes ||
    response.ContentLength !== object.sizeBytes ||
    response.ETag !== object.etag
  ) {
    throw new Error('Object changed or download was incomplete.');
  }
  return { key: object.key, ...digest, content: contentMetadata(response) };
}

async function captureBaseline({ client, identity, now = () => new Date() }) {
  const before = await inventory(client, identity.bucket);
  if (!before.length) throw new Error('Empty baseline cannot establish migration readiness.');
  const objects = [];
  for (const object of before) objects.push(await readFingerprint(client, identity.bucket, object));
  if (JSON.stringify(before) !== JSON.stringify(await inventory(client, identity.bucket))) {
    throw new Error('Source inventory changed during baseline capture.');
  }
  return {
    version: 1,
    capturedAt: now().toISOString(),
    source: identity,
    namespaces: [...MANAGED_STORAGE_NAMESPACES],
    objects
  };
}

function validateBaseline(value) {
  if (
    value?.version !== 1 ||
    !value.source ||
    !Array.isArray(value.objects) ||
    !value.objects.length ||
    value.objects.length > MAX_OBJECTS ||
    JSON.stringify(value.namespaces) !== JSON.stringify(MANAGED_STORAGE_NAMESPACES)
  ) {
    throw new Error('Invalid or incomplete reconciliation baseline.');
  }
  const keys = new Set();
  for (const object of value.objects) {
    const key = managedKey(object.key);
    if (
      keys.has(key) ||
      !Number.isSafeInteger(object.sizeBytes) ||
      object.sizeBytes < 0 ||
      object.sizeBytes > MAX_OBJECT_BYTES ||
      !/^[a-f0-9]{64}$/.test(object.sha256 || '') ||
      !object.content ||
      CONTENT_HEADERS.some(
        (name) => object.content[name] !== null && typeof object.content[name] !== 'string'
      ) ||
      !object.content.Metadata ||
      typeof object.content.Metadata !== 'object' ||
      Array.isArray(object.content.Metadata) ||
      Object.values(object.content.Metadata).some((entry) => typeof entry !== 'string')
    ) {
      throw new Error('Invalid baseline object.');
    }
    keys.add(key);
  }
  return value;
}

function equalContent(left, right) {
  return (
    CONTENT_HEADERS.every((key) => left[key] === right[key]) &&
    JSON.stringify(contentMetadata(left).Metadata) === JSON.stringify(contentMetadata(right).Metadata)
  );
}

async function reconcileStorage({
  client,
  identity,
  baseline,
  verifySource = false,
  now = () => new Date()
}) {
  validateBaseline(baseline);
  const sameStorage =
    baseline.source.endpoint === identity.endpoint && baseline.source.bucket === identity.bucket;
  if (sameStorage !== verifySource)
    throw new Error('Use a distinct destination, or explicit source-verification mode.');
  const before = await inventory(client, identity.bucket);
  const actual = new Map(before.map((object) => [object.key, object]));
  const expectedKeys = new Set(baseline.objects.map((object) => object.key));
  const results = [];
  for (const expected of baseline.objects) {
    const object = actual.get(expected.key);
    let status = 'MISSING';
    if (object) {
      try {
        const found = await readFingerprint(client, identity.bucket, object);
        status =
          found.sizeBytes !== expected.sizeBytes
            ? 'SIZE_MISMATCH'
            : found.sha256 !== expected.sha256
              ? 'CHECKSUM_MISMATCH'
              : !equalContent(found.content, expected.content)
                ? 'METADATA_MISMATCH'
                : 'VERIFIED';
      } catch {
        status = 'READ_FAILED';
      }
    }
    results.push({ key: expected.key, status });
  }
  for (const object of before) {
    if (!expectedKeys.has(object.key)) results.push({ key: object.key, status: 'UNEXPECTED' });
  }
  const stable = JSON.stringify(before) === JSON.stringify(await inventory(client, identity.bucket));
  const blocking = results.filter((result) => result.status !== 'VERIFIED').length;
  return {
    checkedAt: now().toISOString(),
    mode: verifySource ? 'SOURCE_BASELINE_CHECK' : 'DESTINATION_CONTENT_CHECK',
    status: stable && !blocking ? 'PASS' : 'BLOCKED',
    identity,
    inventoryStable: stable,
    verified: results.length - blocking,
    blocking: blocking + (stable ? 0 : 1),
    objects: results,
    scope:
      'Current objects in managed prefixes only; not IAM, anonymous access, signed URLs, versions, DB references, or production approval.'
  };
}

module.exports = { captureBaseline, hashBody, inventory, reconcileStorage, validateBaseline };
