const env = require('../../config/env');
const HttpError = require('../http-error');
const { createLocalStorageProvider, normalizeObjectKey } = require('./local-storage.provider');
const { createS3StorageProvider } = require('./s3-storage.provider');

const STORAGE_PREFIX = 'storage://';
const STORAGE_PROVIDERS = Object.freeze({
  LOCAL: 'local',
  S3: 's3'
});

function objectKeyFromUrl(storedUrl) {
  if (typeof storedUrl !== 'string' || !storedUrl.startsWith(STORAGE_PREFIX)) {
    throw new HttpError(409, 'File is not stored by the configured object storage');
  }

  const value = storedUrl.slice(STORAGE_PREFIX.length);

  try {
    return normalizeObjectKey(value);
  } catch {
    throw new HttpError(400, 'Stored file path is invalid');
  }
}

function toStorageUrl(objectKey) {
  return `${STORAGE_PREFIX}${normalizeObjectKey(objectKey)}`;
}

function createObjectStorage(config = env, dependencies = {}) {
  const providerName = String(config.storageProvider || '')
    .trim()
    .toLowerCase();

  let provider;

  if (providerName === STORAGE_PROVIDERS.LOCAL) {
    provider = createLocalStorageProvider({ root: config.uploadRoot });
  } else if (providerName === STORAGE_PROVIDERS.S3) {
    provider = createS3StorageProvider(
      {
        bucket: config.s3Bucket,
        region: config.s3Region,
        endpoint: config.s3Endpoint,
        publicEndpoint: config.s3PublicEndpoint,
        forcePathStyle: config.s3ForcePathStyle,
        accessKeyId: config.s3AccessKeyId,
        secretAccessKey: config.s3SecretAccessKey
      },
      dependencies.s3
    );
  } else {
    throw new TypeError(`Unsupported storage provider: ${providerName || '(empty)'}`);
  }

  async function checkHealth() {
    return provider.checkHealth();
  }

  async function putObject(objectKey, data, options = {}) {
    const stored = await provider.putObject(objectKey, data, options);

    return {
      ...stored,
      storageUrl: toStorageUrl(stored.key)
    };
  }

  async function deleteObject(storedUrl) {
    return provider.deleteObject(objectKeyFromUrl(storedUrl));
  }

  async function readObject(storedUrl) {
    return provider.readObject(objectKeyFromUrl(storedUrl));
  }

  async function statObject(storedUrl) {
    const object = await provider.statObject(objectKeyFromUrl(storedUrl));

    return object
      ? {
          ...object,
          modifiedAt: object.modifiedAt ? new Date(object.modifiedAt) : null,
          storageUrl: toStorageUrl(object.key)
        }
      : null;
  }

  async function listObjects(prefix = '') {
    const objects = await provider.listObjects(prefix);

    return objects.map((object) => ({
      ...object,
      modifiedAt: new Date(object.modifiedAt),
      storageUrl: toStorageUrl(object.key)
    }));
  }

  async function createDownload(storedUrl, options = {}) {
    return provider.createDownload(objectKeyFromUrl(storedUrl), {
      ...options,
      expiresInSeconds: options.expiresInSeconds ?? config.storageSignedUrlExpiresInSeconds
    });
  }

  function resolveLocalObject(storedUrl) {
    if (typeof provider.resolveObject !== 'function') {
      throw new TypeError('Configured storage provider does not expose a local file path');
    }

    return provider.resolveObject(objectKeyFromUrl(storedUrl));
  }

  return Object.freeze({
    providerName,
    checkHealth,
    createDownload,
    deleteObject,
    listObjects,
    objectKeyFromUrl,
    putObject,
    readObject,
    resolveLocalObject,
    statObject,
    toStorageUrl
  });
}

const objectStorage = createObjectStorage();

module.exports = {
  ...objectStorage,
  STORAGE_PROVIDERS,
  createObjectStorage,
  objectKeyFromUrl,
  toStorageUrl
};
