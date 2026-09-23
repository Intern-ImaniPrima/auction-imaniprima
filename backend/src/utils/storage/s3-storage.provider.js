const {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client
} = require('@aws-sdk/client-s3');
const { getSignedUrl } = require('@aws-sdk/s3-request-presigner');

const { normalizeObjectKey } = require('./local-storage.provider');

function requiredString(value, label) {
  if (typeof value !== 'string' || !value.trim()) {
    throw new TypeError(`${label} is required`);
  }

  return value.trim();
}

function optionalString(value) {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function safeHeaderValue(value, label) {
  const normalized = optionalString(value);
  const hasControlCharacters = normalized
    ? [...normalized].some((character) => {
        const codePoint = character.codePointAt(0);
        return codePoint <= 31 || codePoint === 127;
      })
    : false;

  if (hasControlCharacters) {
    throw new TypeError(`${label} contains invalid control characters`);
  }

  return normalized;
}

function assertObjectData(data) {
  if (!Buffer.isBuffer(data) && !(data instanceof Uint8Array)) {
    throw new TypeError('Storage object data must be a Buffer or Uint8Array');
  }
}

function resolveCredentials(accessKeyId, secretAccessKey) {
  const normalizedAccessKey = optionalString(accessKeyId);
  const normalizedSecretKey = optionalString(secretAccessKey);

  if (Boolean(normalizedAccessKey) !== Boolean(normalizedSecretKey)) {
    throw new TypeError('S3 access key ID and secret access key must be configured together');
  }

  return normalizedAccessKey
    ? {
        accessKeyId: normalizedAccessKey,
        secretAccessKey: normalizedSecretKey
      }
    : undefined;
}

function clientConfiguration({ region, endpoint, forcePathStyle, credentials }) {
  return {
    region,
    forcePathStyle,
    ...(endpoint ? { endpoint } : {}),
    ...(credentials ? { credentials } : {})
  };
}

function normalizePutOptions(options = {}) {
  const metadata = Object.fromEntries(
    Object.entries(options.metadata || {})
      .filter(([, value]) => value !== undefined && value !== null)
      .map(([key, value]) => [key, String(value)])
  );

  return {
    ...(optionalString(options.contentType) ? { ContentType: options.contentType.trim() } : {}),
    ...(optionalString(options.cacheControl) ? { CacheControl: options.cacheControl.trim() } : {}),
    ...(Object.keys(metadata).length > 0 ? { Metadata: metadata } : {})
  };
}

function isMissingObjectError(error) {
  return (
    error?.name === 'NoSuchKey' || error?.name === 'NotFound' || error?.$metadata?.httpStatusCode === 404
  );
}

async function bodyToBuffer(body) {
  if (!body) {
    throw new Error('S3 object response did not contain a body');
  }

  if (Buffer.isBuffer(body)) {
    return body;
  }

  if (body instanceof Uint8Array) {
    return Buffer.from(body);
  }

  if (typeof body.transformToByteArray === 'function') {
    return Buffer.from(await body.transformToByteArray());
  }

  if (typeof body[Symbol.asyncIterator] === 'function') {
    const chunks = [];

    for await (const chunk of body) {
      chunks.push(Buffer.from(chunk));
    }

    return Buffer.concat(chunks);
  }

  throw new TypeError('S3 object body cannot be converted to a Buffer');
}

function contentDisposition(disposition, downloadName) {
  const normalizedDisposition = disposition === 'inline' ? 'inline' : 'attachment';
  const normalizedDownloadName = safeHeaderValue(downloadName, 'S3 download name');

  if (!normalizedDownloadName) {
    return normalizedDisposition;
  }

  const encodedName = encodeURIComponent(normalizedDownloadName).replaceAll("'", '%27');
  return `${normalizedDisposition}; filename*=UTF-8''${encodedName}`;
}

function createS3StorageProvider(options, dependencies = {}) {
  const bucket = requiredString(options.bucket, 'S3 bucket');
  const region = requiredString(options.region || 'us-east-1', 'S3 region');
  const endpoint = optionalString(options.endpoint);
  const publicEndpoint = optionalString(options.publicEndpoint) || endpoint;
  const forcePathStyle = options.forcePathStyle === true;
  const credentials = resolveCredentials(options.accessKeyId, options.secretAccessKey);
  const clientConfig = clientConfiguration({ region, endpoint, forcePathStyle, credentials });
  const signingClientConfig = clientConfiguration({
    region,
    endpoint: publicEndpoint,
    forcePathStyle,
    credentials
  });
  const client = dependencies.client || new S3Client(clientConfig);
  const signingClient = dependencies.signingClient || new S3Client(signingClientConfig);
  const signUrl = dependencies.getSignedUrl || getSignedUrl;

  async function checkHealth() {
    await client.send(
      new ListObjectsV2Command({
        Bucket: bucket,
        MaxKeys: 1
      })
    );

    return {
      status: 'ok',
      bucket,
      region
    };
  }

  async function putObject(objectKey, data, putOptions = {}) {
    assertObjectData(data);
    const key = normalizeObjectKey(objectKey);

    await client.send(
      new PutObjectCommand({
        Bucket: bucket,
        Key: key,
        Body: data,
        ...normalizePutOptions(putOptions)
      })
    );

    return {
      key,
      sizeBytes: data.byteLength
    };
  }

  async function deleteObject(objectKey) {
    const key = normalizeObjectKey(objectKey);

    await client.send(
      new DeleteObjectCommand({
        Bucket: bucket,
        Key: key
      })
    );

    return { deleted: true };
  }

  async function readObject(objectKey) {
    const key = normalizeObjectKey(objectKey);
    const response = await client.send(
      new GetObjectCommand({
        Bucket: bucket,
        Key: key
      })
    );

    return bodyToBuffer(response.Body);
  }

  async function statObject(objectKey) {
    const key = normalizeObjectKey(objectKey);

    try {
      const response = await client.send(
        new HeadObjectCommand({
          Bucket: bucket,
          Key: key
        })
      );

      return {
        key,
        sizeBytes: Number(response.ContentLength || 0),
        modifiedAt: response.LastModified ? new Date(response.LastModified) : null,
        contentType: response.ContentType || null,
        cacheControl: response.CacheControl || null,
        metadata: response.Metadata || {}
      };
    } catch (error) {
      if (isMissingObjectError(error)) {
        return null;
      }

      throw error;
    }
  }

  async function listObjects(prefix = '') {
    const normalizedPrefix = normalizeObjectKey(prefix, { allowEmpty: true });
    const objects = [];
    let continuationToken;

    do {
      const response = await client.send(
        new ListObjectsV2Command({
          Bucket: bucket,
          Prefix: normalizedPrefix ? `${normalizedPrefix}/` : undefined,
          ContinuationToken: continuationToken
        })
      );

      for (const object of response.Contents || []) {
        if (!object.Key) continue;

        const modifiedAt = new Date(object.LastModified || 0);

        if (Number.isNaN(modifiedAt.getTime())) {
          throw new Error(`S3 object ${object.Key} has invalid modification metadata`);
        }

        objects.push({
          key: normalizeObjectKey(object.Key),
          sizeBytes: Number(object.Size || 0),
          modifiedAt
        });
      }

      continuationToken = response.IsTruncated ? response.NextContinuationToken : undefined;

      if (response.IsTruncated && !continuationToken) {
        throw new Error('S3 object listing was truncated without a continuation token');
      }
    } while (continuationToken);

    return objects.sort((left, right) => left.key.localeCompare(right.key));
  }

  async function createDownload(objectKey, downloadOptions = {}) {
    const key = normalizeObjectKey(objectKey);
    const expiresInSeconds = Number(downloadOptions.expiresInSeconds);

    if (!Number.isInteger(expiresInSeconds) || expiresInSeconds < 60 || expiresInSeconds > 3600) {
      throw new TypeError('S3 signed URL expiry must be an integer between 60 and 3600 seconds');
    }

    const command = new GetObjectCommand({
      Bucket: bucket,
      Key: key,
      ResponseContentDisposition: contentDisposition(
        downloadOptions.disposition,
        optionalString(downloadOptions.downloadName)
      ),
      ...(safeHeaderValue(downloadOptions.contentType, 'S3 response content type')
        ? { ResponseContentType: downloadOptions.contentType.trim() }
        : {})
    });
    const signedUrl = await signUrl(signingClient, command, {
      expiresIn: expiresInSeconds
    });

    return {
      mode: 'redirect',
      key,
      signedUrl,
      expiresInSeconds
    };
  }

  return Object.freeze({
    name: 's3',
    checkHealth,
    createDownload,
    deleteObject,
    listObjects,
    putObject,
    readObject,
    statObject
  });
}

module.exports = {
  createS3StorageProvider
};
