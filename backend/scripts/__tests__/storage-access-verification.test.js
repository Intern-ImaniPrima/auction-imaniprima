const { createHash } = require('node:crypto');
const path = require('node:path');
const { GetObjectCommand } = require('@aws-sdk/client-s3');
const {
  checkedUrl,
  verifyStorageAccess
} = require('../../src/modules/storage-migration/storage-access-verification.service');
const { parseArguments } = require('../reconcile-s3-storage');

const date = new Date('2026-10-07T00:00:00Z');
const source = { endpoint: 'http://127.0.0.1:9100', bucket: 'private-source', region: 'us-east-1' };
const target = { ...source, bucket: 'private-target' };
const body = Buffer.from('Synthetic object; no real documents.');
const namespaces = ['fulfillment-evidence', 'listings', 'verifications'];
const freshDate = '20261007T000000Z';
const baseline = () => ({
  version: 1,
  source,
  namespaces,
  objects: namespaces.map((namespace) => ({
    key: `${namespace}/test.txt`,
    sizeBytes: body.length,
    sha256: createHash('sha256').update(body).digest('hex'),
    content: {
      ContentType: 'text/plain',
      CacheControl: null,
      ContentDisposition: null,
      ContentEncoding: null,
      ContentLanguage: null,
      Metadata: {}
    }
  }))
});

function sign(_client, command, options) {
  expect(command).toBeInstanceOf(GetObjectCommand);
  expect(options.expiresIn).toBe(60);
  const url = new URL(`http://127.0.0.1:9100/${command.input.Bucket}/${command.input.Key}`);
  url.searchParams.set('X-Amz-Signature', 'a'.repeat(64));
  url.searchParams.set('X-Amz-Date', options.signingDate.toISOString().replace(/[-:]|\.\d{3}/g, ''));
  url.searchParams.set('X-Amz-Expires', '60');
  url.searchParams.set('X-Amz-Algorithm', 'AWS4-HMAC-SHA256');
  url.searchParams.set('X-Amz-Credential', 'synthetic-private-credential');
  return Promise.resolve(url.href);
}

function probeKind(value) {
  const url = new URL(value);
  if (!url.search) return 'anonymous';
  if (url.searchParams.get('X-Amz-Signature') !== 'a'.repeat(64)) return 'tampered';
  if (url.searchParams.get('X-Amz-Date') !== freshDate) return 'expired';
  return 'signed';
}

function response(status = 200, data = body, headers = {}) {
  return new Response(data, {
    status,
    headers: { 'content-length': String(data.length), 'content-type': 'text/plain', ...headers }
  });
}

function runtime(overrides = {}) {
  return {
    client: {},
    identity: target,
    baseline: baseline(),
    now: () => date,
    signUrl: jest.fn(sign),
    fetchImpl: jest.fn(async (url) => (probeKind(url) === 'signed' ? response() : response(403))),
    ...overrides
  };
}

describe('Private storage and signed URL probes', () => {
  it('checks all objects using GET only and verifies complete namespace coverage', async () => {
    const options = runtime();
    const result = await verifyStorageAccess(options);
    expect(result).toMatchObject({
      status: 'PASS',
      verified: 3,
      blocking: 0,
      emptyNamespaces: [],
      mode: 'DESTINATION_ACCESS_CHECK'
    });
    expect(options.fetchImpl).toHaveBeenCalledTimes(12);
    for (const [, init] of options.fetchImpl.mock.calls)
      expect(init).toMatchObject({ method: 'GET', redirect: 'manual', signal: expect.any(AbortSignal) });
    expect(JSON.stringify(result)).not.toContain('synthetic-private-credential');
    expect(JSON.stringify(result)).not.toContain('X-Amz');
  });
  it('marks missing namespace coverage PARTIAL_SCOPE, not PASS', async () => {
    const value = baseline();
    value.objects = value.objects.filter((object) => !object.key.startsWith('fulfillment-evidence/'));
    expect(await verifyStorageAccess(runtime({ baseline: value }))).toMatchObject({
      status: 'PARTIAL_SCOPE',
      verified: 2,
      emptyNamespaces: ['fulfillment-evidence']
    });
  });
  it('labels UAT source checks explicitly', async () => {
    expect(await verifyStorageAccess(runtime({ identity: source, verifySource: true }))).toMatchObject({
      status: 'PASS',
      mode: 'SOURCE_ACCESS_CHECK'
    });
  });
  it.each([
    ['anonymous', 'anonymousDenied'],
    ['tampered', 'tamperedSignatureDenied'],
    ['expired', 'expiredSignatureDenied']
  ])('blocks storage accepting %s requests', async (kind, field) => {
    const options = runtime();
    options.fetchImpl.mockImplementation(async (url) =>
      ['signed', kind].includes(probeKind(url)) ? response() : response(403)
    );
    const result = await verifyStorageAccess(options);
    expect(result).toMatchObject({ status: 'BLOCKED', blocking: 3 });
    expect(result.objects[0][field]).toBe(false);
  });
  it.each([301, 302, 404, 429, 500])('does not treat HTTP %s as permission denial', async (status) => {
    const options = runtime();
    options.fetchImpl.mockImplementation(async (url) => response(probeKind(url) === 'signed' ? 200 : status));
    expect(await verifyStorageAccess(options)).toMatchObject({ status: 'BLOCKED', blocking: 3 });
  });
  it.each(['bytes', 'length', 'mime', 'encoding', 'signed-denied'])(
    'blocks an invalid signed download: %s',
    async (kind) => {
      const options = runtime();
      options.fetchImpl.mockImplementation(async (url) => {
        if (probeKind(url) !== 'signed') return response(403);
        if (kind === 'bytes') return response(200, Buffer.alloc(body.length, 65));
        if (kind === 'length') return response(200, body, { 'content-length': '1' });
        if (kind === 'mime') return response(200, body, { 'content-type': 'text/html' });
        if (kind === 'encoding') return response(200, body, { 'content-encoding': 'gzip' });
        return response(403);
      });
      const result = await verifyStorageAccess(options);
      expect(result).toMatchObject({ status: 'BLOCKED', blocking: 3 });
      expect(result.objects.every((object) => !object.signedContentVerified)).toBe(true);
    }
  );
  it('suppresses exception details containing signed URLs', async () => {
    const options = runtime({
      fetchImpl: jest.fn().mockRejectedValue(new Error('https://secret/?X-Amz-Signature=secret'))
    });
    const result = await verifyStorageAccess(options);
    expect(result.objects.every((object) => object.status === 'PROBE_FAILED')).toBe(true);
    expect(JSON.stringify(result)).not.toContain('Signature=secret');
  });
  it('rejects a malformed baseline before signing or fetching', async () => {
    const value = baseline();
    value.objects[0].key = '../private';
    const options = runtime({ baseline: value });
    await expect(verifyStorageAccess(options)).rejects.toThrow();
    expect(options.signUrl).not.toHaveBeenCalled();
    expect(options.fetchImpl).not.toHaveBeenCalled();
  });
  it('rejects source used as destination before signing or fetching', async () => {
    const options = runtime({ identity: source });
    await expect(verifyStorageAccess(options)).rejects.toThrow('distinct destination');
    expect(options.fetchImpl).not.toHaveBeenCalled();
  });
  it('rejects a foreign signed destination before any HTTP request', async () => {
    const options = runtime();
    options.signUrl.mockImplementation(async (...args) =>
      (await sign(...args)).replace('127.0.0.1:9100', 'attacker.example')
    );
    expect(await verifyStorageAccess(options)).toMatchObject({ status: 'BLOCKED', blocking: 3 });
    expect(options.fetchImpl).not.toHaveBeenCalled();
  });
  it('checks that the signer honors the expired signing date', async () => {
    const options = runtime();
    options.signUrl.mockImplementation((client, command, args) =>
      sign(client, command, { ...args, signingDate: date })
    );
    expect(await verifyStorageAccess(options)).toMatchObject({ status: 'BLOCKED', blocking: 3 });
    expect(options.fetchImpl).not.toHaveBeenCalled();
  });
  it('cancels unused denial response bodies', async () => {
    const responses = [];
    const options = runtime({
      fetchImpl: jest.fn(async (url) => {
        if (probeKind(url) === 'signed') return response();
        const result = response(403);
        responses.push(jest.spyOn(result.body, 'cancel'));
        return result;
      })
    });
    await verifyStorageAccess(options);
    expect(responses).toHaveLength(9);
    expect(responses.every((cancel) => cancel.mock.calls.length === 1)).toBe(true);
  });
});

describe('Signed URL boundary and CLI mode', () => {
  async function urlFor(identity = target) {
    return sign({}, new GetObjectCommand({ Bucket: identity.bucket, Key: 'verifications/test.txt' }), {
      expiresIn: 60,
      signingDate: date
    });
  }
  it('allows configured HTTPS virtual-hosted buckets', async () => {
    const identity = { ...target, endpoint: 'https://s3.example.com' };
    const url = new URL(await urlFor(identity));
    url.hostname = `${identity.bucket}.s3.example.com`;
    url.port = '';
    url.protocol = 'https:';
    url.pathname = '/verifications/test.txt';
    expect(checkedUrl(url.href, identity, 'verifications/test.txt', date).hostname).toBe(
      'private-target.s3.example.com'
    );
  });
  it.each([
    'signature',
    'ttl',
    'date',
    'path',
    'credentials',
    'fragment',
    'foreign',
    'algorithm',
    'duplicate'
  ])('rejects malformed signed URL: %s', async (kind) => {
    const url = new URL(await urlFor());
    if (kind === 'signature') url.searchParams.set('X-Amz-Signature', 'short');
    if (kind === 'ttl') url.searchParams.set('X-Amz-Expires', '3600');
    if (kind === 'date') url.searchParams.set('X-Amz-Date', 'different');
    if (kind === 'path') url.pathname = '/private-target/other/file';
    if (kind === 'credentials') url.username = 'secret';
    if (kind === 'fragment') url.hash = 'secret';
    if (kind === 'foreign') url.hostname = 'attacker.example';
    if (kind === 'algorithm') url.searchParams.set('X-Amz-Algorithm', 'none');
    if (kind === 'duplicate') url.searchParams.append('X-Amz-Signature', 'a'.repeat(64));
    expect(() => checkedUrl(url.href, target, 'verifications/test.txt', date)).toThrow();
  });
  it('requires report and explicit source verification when chosen', () => {
    const manifest = path.resolve(__dirname, '../../test-results/storage-reconciliation/baseline.json');
    const report = path.resolve(__dirname, '../../test-results/storage-reconciliation/access.json');
    const args = ['--check-access', '--env', '.env.uat', '--manifest', manifest];
    expect(() => parseArguments(args)).toThrow();
    expect(parseArguments([...args, '--report', report, '--verify-source'])).toMatchObject({
      mode: '--check-access',
      verifySource: true
    });
  });
});
