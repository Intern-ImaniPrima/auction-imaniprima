const { Readable } = require('node:stream');
const { GetObjectCommand } = require('@aws-sdk/client-s3');
const { getSignedUrl } = require('@aws-sdk/s3-request-presigner');
const { hashBody, validateBaseline } = require('./storage-reconciliation.service');
const { MANAGED_STORAGE_NAMESPACES } = require('./storage-reference.service');

function checkedUrl(value, identity, key, signingDate) {
  const url = new URL(value);
  const endpoint = new URL(identity.endpoint);
  const virtualOrigin = `${endpoint.protocol}//${identity.bucket}.${endpoint.host}`;
  const pathStyle = url.origin === endpoint.origin;
  const expectedPath = pathStyle ? `/${identity.bucket}/${key}` : `/${key}`;
  const loopback = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
  if (
    url.username ||
    url.password ||
    url.hash ||
    (!pathStyle && url.origin !== virtualOrigin) ||
    decodeURIComponent(url.pathname) !== expectedPath ||
    (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)) ||
    url.searchParams.getAll('X-Amz-Signature').length !== 1 ||
    !/^[a-f0-9]{64}$/.test(url.searchParams.get('X-Amz-Signature') || '') ||
    url.searchParams.getAll('X-Amz-Expires').length !== 1 ||
    url.searchParams.get('X-Amz-Expires') !== '60' ||
    url.searchParams.getAll('X-Amz-Date').length !== 1 ||
    url.searchParams.get('X-Amz-Date') !== signingDate.toISOString().replace(/[-:]|\.\d{3}/g, '') ||
    url.searchParams.get('X-Amz-Algorithm') !== 'AWS4-HMAC-SHA256'
  ) {
    throw new Error('Unexpected signed URL destination or authentication format.');
  }
  return url;
}

async function fetchProbe(url, fetchImpl) {
  return fetchImpl(url.href, {
    method: 'GET',
    redirect: 'manual',
    signal: AbortSignal.timeout(10000),
    headers: { 'accept-encoding': 'identity' }
  });
}

async function denied(url, fetchImpl) {
  const response = await fetchProbe(url, fetchImpl);
  try {
    return response.status === 403;
  } finally {
    await response.body?.cancel();
  }
}

async function signedContent(url, expected, fetchImpl) {
  const response = await fetchProbe(url, fetchImpl);
  if (response.status !== 200 || !response.body) {
    await response.body?.cancel();
    return false;
  }
  // Do not let transparent HTTP decompression masquerade as raw stored bytes.
  if (response.headers.get('content-encoding') && response.headers.get('content-encoding') !== 'identity') {
    await response.body.cancel();
    return false;
  }
  const fingerprint = await hashBody(Readable.fromWeb(response.body));
  return (
    fingerprint.sha256 === expected.sha256 &&
    fingerprint.sizeBytes === expected.sizeBytes &&
    response.headers.get('content-length') === String(expected.sizeBytes) &&
    response.headers.get('content-type') === expected.content.ContentType
  );
}

async function verifyStorageAccess({
  client,
  identity,
  baseline,
  verifySource = false,
  signUrl = getSignedUrl,
  fetchImpl = fetch,
  now = () => new Date()
}) {
  validateBaseline(baseline);
  const sameStorage =
    baseline.source.endpoint === identity.endpoint && baseline.source.bucket === identity.bucket;
  if (sameStorage !== verifySource)
    throw new Error('Use a distinct destination, or explicit source-verification mode.');
  const objects = [];
  for (const expected of baseline.objects) {
    const result = {
      key: expected.key,
      anonymousDenied: false,
      signedContentVerified: false,
      tamperedSignatureDenied: false,
      expiredSignatureDenied: false,
      status: 'BLOCKED'
    };
    try {
      const command = new GetObjectCommand({ Bucket: identity.bucket, Key: expected.key });
      const date = now();
      const signed = checkedUrl(
        await signUrl(client, command, { expiresIn: 60, signingDate: date }),
        identity,
        expected.key,
        date
      );
      const anonymous = new URL(signed);
      anonymous.search = '';
      const tampered = new URL(signed);
      const signature = tampered.searchParams.get('X-Amz-Signature');
      tampered.searchParams.set(
        'X-Amz-Signature',
        `${signature[0] === '0' ? '1' : '0'}${signature.slice(1)}`
      );
      const expiredDate = new Date(date.getTime() - 120000);
      const expired = checkedUrl(
        await signUrl(client, command, {
          expiresIn: 60,
          signingDate: expiredDate
        }),
        identity,
        expected.key,
        expiredDate
      );
      result.signedContentVerified = await signedContent(signed, expected, fetchImpl);
      result.anonymousDenied = await denied(anonymous, fetchImpl);
      result.tamperedSignatureDenied = await denied(tampered, fetchImpl);
      result.expiredSignatureDenied = await denied(expired, fetchImpl);
      if (
        result.signedContentVerified &&
        result.anonymousDenied &&
        result.tamperedSignatureDenied &&
        result.expiredSignatureDenied
      )
        result.status = 'VERIFIED';
    } catch {
      // SDK/fetch errors may contain credentials, signed query strings, or private keys.
      result.status = 'PROBE_FAILED';
    }
    objects.push(result);
  }
  const emptyNamespaces = MANAGED_STORAGE_NAMESPACES.filter(
    (namespace) => !baseline.objects.some((object) => object.key.startsWith(`${namespace}/`))
  );
  const blocking = objects.filter((object) => object.status !== 'VERIFIED').length;
  return {
    checkedAt: now().toISOString(),
    mode: verifySource ? 'SOURCE_ACCESS_CHECK' : 'DESTINATION_ACCESS_CHECK',
    status: blocking ? 'BLOCKED' : emptyNamespaces.length ? 'PARTIAL_SCOPE' : 'PASS',
    identity,
    verified: objects.length - blocking,
    blocking,
    emptyNamespaces,
    objects,
    scope:
      'Direct object GET and presigned GET only; not application RBAC, IAM mutation/admin denial, historical versions, restore, or production approval.'
  };
}

module.exports = { checkedUrl, verifyStorageAccess };
