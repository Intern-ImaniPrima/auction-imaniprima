const crypto = require('crypto');
const { constants: fsConstants } = require('fs');
const fs = require('fs/promises');
const path = require('path');

function normalizeObjectKey(value, { allowEmpty = false } = {}) {
  if (typeof value !== 'string') {
    throw new TypeError('Storage object key must be a string');
  }

  const normalized = value.trim().replaceAll('\\', '/');

  if (allowEmpty && normalized === '') {
    return '';
  }

  const segments = normalized.split('/');
  const invalid =
    !normalized ||
    normalized.startsWith('/') ||
    path.posix.isAbsolute(normalized) ||
    path.win32.isAbsolute(normalized) ||
    segments.some((segment) => !segment || segment === '.' || segment === '..');

  if (invalid) {
    throw new TypeError('Storage object key is invalid');
  }

  return segments.join('/');
}

function resolveObjectPath(root, objectKey) {
  const normalizedKey = normalizeObjectKey(objectKey);
  const absoluteRoot = path.resolve(root);
  const absolutePath = path.resolve(absoluteRoot, ...normalizedKey.split('/'));

  if (!absolutePath.startsWith(`${absoluteRoot}${path.sep}`)) {
    throw new TypeError('Storage object key resolves outside the configured root');
  }

  return {
    absolutePath,
    key: normalizedKey
  };
}

function assertObjectData(data) {
  if (!Buffer.isBuffer(data) && !(data instanceof Uint8Array)) {
    throw new TypeError('Storage object data must be a Buffer or Uint8Array');
  }
}

function createLocalStorageProvider({ root }) {
  if (typeof root !== 'string' || !root.trim()) {
    throw new TypeError('Local storage root is required');
  }

  const absoluteRoot = path.resolve(root);

  async function checkHealth() {
    await fs.mkdir(absoluteRoot, { recursive: true });
    await fs.access(absoluteRoot, fsConstants.R_OK | fsConstants.W_OK);

    return {
      status: 'ok'
    };
  }

  async function putObject(objectKey, data) {
    assertObjectData(data);

    const object = resolveObjectPath(absoluteRoot, objectKey);
    const directory = path.dirname(object.absolutePath);
    const temporaryPath = path.join(
      directory,
      `.${path.basename(object.absolutePath)}.${crypto.randomUUID()}.tmp`
    );

    await fs.mkdir(directory, { recursive: true });

    try {
      await fs.writeFile(temporaryPath, data, { flag: 'wx' });
      await fs.rename(temporaryPath, object.absolutePath);
    } catch (error) {
      await fs.unlink(temporaryPath).catch(() => undefined);
      throw error;
    }

    return {
      key: object.key,
      sizeBytes: data.byteLength
    };
  }

  async function deleteObject(objectKey) {
    const object = resolveObjectPath(absoluteRoot, objectKey);

    try {
      await fs.unlink(object.absolutePath);
      return { deleted: true };
    } catch (error) {
      if (error.code === 'ENOENT') {
        return { deleted: false };
      }

      throw error;
    }
  }

  async function readObject(objectKey) {
    const object = resolveObjectPath(absoluteRoot, objectKey);
    return fs.readFile(object.absolutePath);
  }

  async function statObject(objectKey) {
    const object = resolveObjectPath(absoluteRoot, objectKey);

    try {
      const stats = await fs.stat(object.absolutePath);

      if (!stats.isFile()) {
        return null;
      }

      return {
        key: object.key,
        sizeBytes: stats.size,
        modifiedAt: stats.mtime,
        metadata: {}
      };
    } catch (error) {
      if (error.code === 'ENOENT') {
        return null;
      }

      throw error;
    }
  }

  async function listObjects(prefix = '') {
    const normalizedPrefix = normalizeObjectKey(prefix, { allowEmpty: true });
    const directory = normalizedPrefix
      ? resolveObjectPath(absoluteRoot, normalizedPrefix).absolutePath
      : absoluteRoot;
    const objects = [];

    async function walk(currentDirectory, currentPrefix) {
      let entries;

      try {
        entries = await fs.readdir(currentDirectory, { withFileTypes: true });
      } catch (error) {
        if (error.code === 'ENOENT') return;
        throw error;
      }

      for (const entry of entries) {
        const key = currentPrefix ? `${currentPrefix}/${entry.name}` : entry.name;
        const absolutePath = path.join(currentDirectory, entry.name);

        if (entry.isDirectory()) {
          await walk(absolutePath, key);
          continue;
        }

        if (!entry.isFile()) continue;

        try {
          const stats = await fs.stat(absolutePath);
          objects.push({
            key: normalizeObjectKey(key),
            sizeBytes: stats.size,
            modifiedAt: stats.mtime
          });
        } catch (error) {
          if (error.code !== 'ENOENT') throw error;
        }
      }
    }

    await walk(directory, normalizedPrefix);
    return objects.sort((left, right) => left.key.localeCompare(right.key));
  }

  function resolveObject(objectKey) {
    return resolveObjectPath(absoluteRoot, objectKey);
  }

  async function createDownload(objectKey) {
    const object = resolveObject(objectKey);
    await fs.access(object.absolutePath, fsConstants.R_OK);

    return {
      mode: 'local',
      key: object.key,
      absolutePath: object.absolutePath
    };
  }

  return Object.freeze({
    name: 'local',
    checkHealth,
    createDownload,
    deleteObject,
    listObjects,
    putObject,
    readObject,
    resolveObject,
    statObject
  });
}

module.exports = {
  createLocalStorageProvider,
  normalizeObjectKey
};
