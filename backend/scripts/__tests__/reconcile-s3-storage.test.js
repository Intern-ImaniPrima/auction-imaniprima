const fs = require('node:fs/promises');
const path = require('node:path');
const { Readable } = require('node:stream');
const { randomUUID } = require('node:crypto');
const { GetObjectCommand, ListObjectsV2Command, S3Client } = require('@aws-sdk/client-s3');
const {
  captureBaseline,
  hashBody,
  inventory,
  reconcileStorage,
  validateBaseline
} = require('../../src/modules/storage-migration/storage-reconciliation.service');
const { execute, parseArguments, storageConfig } = require('../reconcile-s3-storage');

const source = { endpoint: 'http://127.0.0.1:9100', bucket: 'private-source', region: 'us-east-1' };
const target = { ...source, bucket: 'private-target' };
const key = 'verifications/test.pdf';
const data = Buffer.from('synthetic private document');
const date = new Date('2026-10-07T00:00:00Z');
const entry = { Key: key, Size: data.length, ETag: '"test-etag"', LastModified: date };
const env = {
  S3_ENDPOINT: source.endpoint,
  S3_BUCKET: source.bucket,
  S3_ACCESS_KEY_ID: 'test-only',
  S3_SECRET_ACCESS_KEY: 'test-only-not-real'
};

function storage({ contents = [entry], body = data, content = {}, failRead = false } = {}) {
  return {
    send: jest.fn(async (command) => {
      if (command instanceof ListObjectsV2Command) {
        expect(command.input.Bucket).toBeTruthy();
        return { Contents: contents.filter((object) => object.Key.startsWith(command.input.Prefix)) };
      }
      expect(command).toBeInstanceOf(GetObjectCommand);
      expect(command.input.IfMatch).toBe('"test-etag"');
      if (failRead) throw new Error('Secret endpoint with confidential query');
      return {
        Body: Readable.from([body]),
        ContentLength: body.length,
        ETag: '"test-etag"',
        ContentType: 'application/pdf',
        Metadata: { sha256: 'original', purpose: 'verification' },
        ...content
      };
    })
  };
}

describe('Read-only S3 reconciliation', () => {
  let baseline;
  beforeEach(async () => {
    baseline = await captureBaseline({ client: storage(), identity: source, now: () => date });
  });
  afterEach(() => jest.restoreAllMocks());

  it('captures streamed SHA-256 and metadata, using only list/get operations', async () => {
    const client = storage();
    const captured = await captureBaseline({ client, identity: source });
    expect(captured.objects[0]).toMatchObject({
      key,
      sizeBytes: data.length,
      sha256: expect.stringMatching(/^[a-f0-9]{64}$/),
      content: { ContentType: 'application/pdf', Metadata: { purpose: 'verification', sha256: 'original' } }
    });
    expect(
      client.send.mock.calls.every(
        ([command]) => command instanceof GetObjectCommand || command instanceof ListObjectsV2Command
      )
    ).toBe(true);
  });
  it('passes a distinct destination with identical contents regardless of metadata order', async () => {
    const client = storage({ content: { Metadata: { purpose: 'verification', sha256: 'original' } } });
    await expect(reconcileStorage({ client, identity: target, baseline })).resolves.toMatchObject({
      status: 'PASS',
      verified: 1,
      mode: 'DESTINATION_CONTENT_CHECK'
    });
  });
  it('rejects source masquerading as a destination before network access', async () => {
    const client = storage();
    await expect(reconcileStorage({ client, identity: source, baseline })).rejects.toThrow(
      'distinct destination'
    );
    expect(client.send).not.toHaveBeenCalled();
  });
  it('labels source verification explicitly, not as a successful migration', async () => {
    await expect(
      reconcileStorage({ client: storage(), identity: source, baseline, verifySource: true })
    ).resolves.toMatchObject({ status: 'PASS', mode: 'SOURCE_BASELINE_CHECK' });
  });
  it('rejects source mode with a different destination', async () => {
    await expect(
      reconcileStorage({ client: storage(), identity: target, baseline, verifySource: true })
    ).rejects.toThrow();
  });
  it.each([
    ['MISSING', { contents: [] }],
    ['CHECKSUM_MISMATCH', { body: Buffer.alloc(data.length, 65) }],
    ['METADATA_MISMATCH', { content: { CacheControl: 'public' } }],
    ['METADATA_MISMATCH', { content: { ContentType: 'text/html' } }],
    ['METADATA_MISMATCH', { content: { Metadata: {} } }],
    ['READ_FAILED', { failRead: true }]
  ])('blocks %s', async (status, settings) => {
    const result = await reconcileStorage({ client: storage(settings), identity: target, baseline });
    expect(result).toMatchObject({ status: 'BLOCKED', blocking: 1, objects: [{ key, status }] });
    expect(JSON.stringify(result)).not.toContain('confidential');
  });
  it('blocks a size mismatch', async () => {
    const body = Buffer.from('longer synthetic content for testing');
    const client = storage({ body, contents: [{ ...entry, Size: body.length }] });
    const result = await reconcileStorage({ client, identity: target, baseline });
    expect(result.objects[0].status).toBe('SIZE_MISMATCH');
  });
  it('blocks unexpected objects', async () => {
    const result = await reconcileStorage({
      client: storage({ contents: [entry, { ...entry, Key: 'listings/new.jpg' }] }),
      identity: target,
      baseline
    });
    expect(result).toMatchObject({ status: 'BLOCKED', blocking: 1 });
    expect(result.objects).toContainEqual({ key: 'listings/new.jpg', status: 'UNEXPECTED' });
  });
  it('rejects empty baselines', async () => {
    await expect(captureBaseline({ client: storage({ contents: [] }), identity: source })).rejects.toThrow(
      'Empty'
    );
  });
  it('detects source changes between inventories', async () => {
    const client = storage();
    const original = client.send.getMockImplementation();
    let lists = 0;
    client.send.mockImplementation(async (command) => {
      if (command instanceof ListObjectsV2Command && ++lists > 3) return { Contents: [] };
      return original(command);
    });
    await expect(captureBaseline({ client, identity: source })).rejects.toThrow('changed');
    lists = 0;
    const result = await reconcileStorage({ client, identity: target, baseline });
    expect(result).toMatchObject({ status: 'BLOCKED', inventoryStable: false });
  });
  it('supports paginated listings', async () => {
    const client = {
      send: jest.fn(async (command) => {
        if (command.input.Prefix !== 'verifications/') return {};
        return command.input.ContinuationToken
          ? { Contents: [entry] }
          : { IsTruncated: true, NextContinuationToken: 'next' };
      })
    };
    expect(await inventory(client, source.bucket)).toHaveLength(1);
    expect(client.send).toHaveBeenCalledTimes(4);
  });
  it.each([undefined, 'repeat'])('rejects invalid/repeating pagination token %s', async (token) => {
    const client = { send: jest.fn().mockResolvedValue({ IsTruncated: true, NextContinuationToken: token }) };
    await expect(inventory(client, source.bucket)).rejects.toThrow('pagination');
  });
  it('destroys download streams on truncated downloads', async () => {
    const body = Readable.from([Buffer.from('short')]);
    const client = storage({ content: { Body: body, ContentLength: data.length } });
    await expect(captureBaseline({ client, identity: source })).rejects.toThrow('incomplete');
    expect(body.destroyed).toBe(true);
  });
  it('rejects an absent response body', async () => {
    await expect(hashBody(null)).rejects.toThrow('readable body');
  });
  it.each(['../secret', 'verifications/../secret', 'other/key', ' verifications/a', 'verifications\\a'])(
    'rejects unsafe manifest key %s before network access',
    async (unsafeKey) => {
      baseline.objects[0].key = unsafeKey;
      const client = storage();
      await expect(reconcileStorage({ client, identity: target, baseline })).rejects.toThrow();
      expect(client.send).not.toHaveBeenCalled();
    }
  );
  it.each(['checksum', 'duplicate', 'metadata', 'empty', 'namespace'])(
    'rejects malformed baseline: %s',
    (kind) => {
      if (kind === 'checksum') baseline.objects[0].sha256 = 'etag-is-not-sha256';
      if (kind === 'duplicate') baseline.objects.push(baseline.objects[0]);
      if (kind === 'metadata') baseline.objects[0].content.Metadata = [];
      if (kind === 'empty') baseline.objects = [];
      if (kind === 'namespace') baseline.namespaces = ['verifications'];
      expect(() => validateBaseline(baseline)).toThrow();
    }
  );
});

describe('Reconciliation CLI boundaries', () => {
  const root = path.resolve(__dirname, '../../test-results/storage-reconciliation');
  const args = ['--capture', '--env', '.env.uat', '--manifest', path.join(root, 'test.json')];
  afterEach(() => jest.restoreAllMocks());
  it('accepts UAT runtime credentials without choosing administrator credentials', () => {
    const configured = storageConfig({
      S3_PUBLIC_ENDPOINT: source.endpoint,
      S3_BUCKET: source.bucket,
      S3_RUNTIME_ACCESS_KEY_ID: 'runtime',
      S3_RUNTIME_SECRET_ACCESS_KEY: 'test-only'
    });
    expect(configured.options.credentials.accessKeyId).toBe('runtime');
    expect(configured.options.forcePathStyle).toBe(true);
  });
  it.each([
    'http://storage.example.com',
    'https://user:pass@example.com',
    'https://example.com?secret=x',
    'https://example.com/path',
    'ftp://example.com'
  ])('rejects insecure or credential-bearing endpoint %s', (endpoint) => {
    expect(() => storageConfig({ ...env, S3_ENDPOINT: endpoint })).toThrow();
  });
  it('requires explicit credentials, never falls back to root', () => {
    expect(() =>
      storageConfig({
        S3_ENDPOINT: source.endpoint,
        S3_BUCKET: source.bucket,
        MINIO_ROOT_USER: 'root',
        MINIO_ROOT_PASSWORD: 'test-only'
      })
    ).toThrow('Explicit');
  });
  it.each(['S3_ACCESS_KEY_ID', 'S3_SECRET_ACCESS_KEY'])(
    'rejects a partial explicit credential pair: %s',
    (field) => {
      expect(() =>
        storageConfig({
          S3_ENDPOINT: source.endpoint,
          S3_BUCKET: source.bucket,
          S3_RUNTIME_ACCESS_KEY_ID: 'runtime',
          S3_RUNTIME_SECRET_ACCESS_KEY: 'test-only',
          [field]: 'partial'
        })
      ).toThrow('Explicit');
    }
  );
  it('supports an explicitly supplied temporary session token without persisting it in identity', () => {
    const result = storageConfig({ ...env, S3_SESSION_TOKEN: 'synthetic-session' });
    expect(result.options.credentials.sessionToken).toBe('synthetic-session');
    expect(JSON.stringify(result.identity)).not.toContain('synthetic-session');
  });
  it('rejects disabled TLS verification before accessing files or network', async () => {
    const saved = process.env.NODE_TLS_REJECT_UNAUTHORIZED;
    process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';
    try {
      await expect(execute(args)).rejects.toThrow('TLS certificate');
    } finally {
      if (saved === undefined) delete process.env.NODE_TLS_REJECT_UNAUTHORIZED;
      else process.env.NODE_TLS_REJECT_UNAUTHORIZED = saved;
    }
  });
  it('validates force-path-style values', () => {
    expect(() => storageConfig({ ...env, S3_FORCE_PATH_STYLE: 'maybe' })).toThrow();
  });
  it('requires explicit operation and files', () => {
    expect(parseArguments(args).mode).toBe('--capture');
    expect(() => parseArguments(['--apply'])).toThrow();
    expect(() => parseArguments(['--compare', ...args.slice(1)])).toThrow();
  });
  it.each(['.env', 'backend/.env.uat', 'backend/test-results/storage-reconciliation/../secret.json'])(
    'rejects output outside confidential ignored reports: %s',
    (output) => {
      expect(() => parseArguments([...args.slice(0, -1), output])).toThrow();
    }
  );
  it('rejects capture combined with source-verify or report', () => {
    expect(() => parseArguments([...args, '--verify-source'])).toThrow();
    expect(() => parseArguments([...args, '--report', path.join(root, 'another.json')])).toThrow();
  });
  it('never overwrites an existing manifest', async () => {
    const directory = path.join(root, randomUUID());
    await fs.mkdir(directory, { recursive: true });
    const config = path.join(directory, '.env');
    const manifest = path.join(directory, 'baseline.json');
    try {
      await fs.writeFile(
        config,
        Object.entries(env)
          .map(([name, value]) => `${name}=${value}`)
          .join('\n')
      );
      await fs.writeFile(manifest, 'retained');
      const send = jest.spyOn(S3Client.prototype, 'send');
      await expect(execute(['--capture', '--env', config, '--manifest', manifest])).rejects.toMatchObject({
        code: 'EEXIST'
      });
      expect(send).not.toHaveBeenCalled();
      expect(await fs.readFile(manifest, 'utf8')).toBe('retained');
    } finally {
      await fs.rm(directory, { recursive: true, force: true });
    }
  });
  it('cleans an incomplete manifest without changing storage or logging credentials', async () => {
    const directory = path.join(root, randomUUID());
    await fs.mkdir(directory, { recursive: true });
    const config = path.join(directory, '.env');
    const manifest = path.join(directory, 'baseline.json');
    try {
      await fs.writeFile(
        config,
        Object.entries(env)
          .map(([name, value]) => `${name}=${value}`)
          .join('\n')
      );
      jest.spyOn(S3Client.prototype, 'send').mockRejectedValue(new Error('synthetic failure'));
      const output = { log: jest.fn() };
      await expect(
        execute(['--capture', '--env', config, '--manifest', manifest], { output })
      ).rejects.toThrow();
      await expect(fs.access(manifest)).rejects.toMatchObject({ code: 'ENOENT' });
      expect(output.log).not.toHaveBeenCalled();
    } finally {
      await fs.rm(directory, { recursive: true, force: true });
    }
  });
});
