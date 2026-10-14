const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const {
  DeleteObjectCommand,
  GetObjectCommand,
  ListBucketsCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client
} = require('@aws-sdk/client-s3');
const {
  assertService,
  backupDirectory,
  cleanupOwned,
  digest,
  inventory,
  restartSources,
  restoreWorker,
  sameInventory,
  validateArchive
} = require('../verify-minio-backup');

const project = 'auction_imaniprima_uat';
const archive = { name: 'minio-data.tar.gz', sizeBytes: 42, sha256: 'a'.repeat(64) };
const manifest = () => ({
  sourceProject: project,
  files: [archive],
  minioInventory: { buckets: [], objects: [] }
});

describe('Network-isolated restore worker', () => {
  let saved;
  beforeEach(() => {
    saved = { ...process.env };
    const id = randomUUID();
    process.env.DRILL_ID = id;
    process.env.DRILL_ENDPOINT = `http://auction-restore-minio-${id}:9000`;
    process.env.DRILL_BUCKET = 'private';
    process.env.MINIO_ROOT_USER = 'test-only';
    process.env.MINIO_ROOT_PASSWORD = 'test-only-not-a-real-credential';
  });
  afterEach(() => {
    for (const key of [
      'DRILL_ID',
      'DRILL_ENDPOINT',
      'DRILL_BUCKET',
      'MINIO_ROOT_USER',
      'MINIO_ROOT_PASSWORD'
    ]) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
    jest.restoreAllMocks();
  });
  it.each(['http://minio:9000', 'http://127.0.0.1:9100', 'https://example.com'])(
    'rejects non-drill endpoint %s',
    async (endpoint) => {
      process.env.DRILL_ENDPOINT = endpoint;
      const send = jest.spyOn(S3Client.prototype, 'send');
      await expect(restoreWorker('write')).rejects.toThrow('Invalid drill endpoint');
      expect(send).not.toHaveBeenCalled();
    }
  );
  it.each(['write', 'read'])(
    'checks %s content and metadata using the temporary object namespace',
    async (action) => {
      const send = jest.spyOn(S3Client.prototype, 'send').mockImplementation(async (command) => {
        expect(command.input.Bucket).toBe('private');
        expect(command.input.Key).toBe(`restore-drill/${process.env.DRILL_ID}.txt`);
        if (command instanceof PutObjectCommand) return {};
        expect(command).toBeInstanceOf(GetObjectCommand);
        return {
          Body: [Buffer.from('Isolated MinIO restore drill; not a production object.')],
          ContentType: 'text/plain',
          Metadata: { purpose: 'isolated-restore' }
        };
      });
      await expect(restoreWorker(action)).resolves.toEqual({ status: 'PASS' });
      expect(send).toHaveBeenCalledTimes(action === 'write' ? 2 : 1);
    }
  );
  it('deletes only the temporary test object before collecting final inventory', async () => {
    const send = jest.spyOn(S3Client.prototype, 'send').mockImplementation(async (command) => {
      if (command instanceof DeleteObjectCommand) {
        expect(command.input).toEqual({
          Bucket: 'private',
          Key: `restore-drill/${process.env.DRILL_ID}.txt`
        });
        return {};
      }
      expect(command).toBeInstanceOf(ListBucketsCommand);
      return { Buckets: [] };
    });
    await expect(restoreWorker('delete')).resolves.toEqual({ buckets: [], objects: [] });
    expect(send).toHaveBeenCalledTimes(2);
  });
  it('rejects unexpected actions without writing to storage', async () => {
    const send = jest.spyOn(S3Client.prototype, 'send');
    await expect(restoreWorker('reset')).rejects.toThrow('Unsupported drill action');
    expect(send).not.toHaveBeenCalled();
  });
  it('detects damaged persisted content', async () => {
    jest
      .spyOn(S3Client.prototype, 'send')
      .mockResolvedValue({ Body: [Buffer.from('corrupted')], ContentType: 'text/plain' });
    await expect(restoreWorker('read')).rejects.toThrow();
  });
});

describe('MinIO backup and isolated restore safety', () => {
  it('validates UAT and legacy development manifests', () => {
    expect(validateArchive(manifest())).toEqual(archive);
    expect(validateArchive({ sourceProject: 'auction_imaniprima', files: [archive] })).toEqual(archive);
  });
  it.each([
    ['foreign project', { ...manifest(), sourceProject: 'production' }],
    ['missing archive', { ...manifest(), files: [] }],
    ['duplicate archive', { ...manifest(), files: [archive, archive] }],
    ['path traversal', { ...manifest(), files: [{ ...archive, name: '../minio-data.tar.gz' }] }],
    ['invalid hash', { ...manifest(), files: [{ ...archive, sha256: 'invalid' }] }],
    ['invalid size', { ...manifest(), files: [{ ...archive, sizeBytes: -1 }] }],
    ['missing UAT baseline', { ...manifest(), minioInventory: undefined }]
  ])('rejects %s before allocating restore resources', (_name, value) => {
    expect(() => validateArchive(value)).toThrow();
  });
  it('requires running source services owned by the selected Compose project', () => {
    const inspected = {
      State: { Running: true },
      Config: {
        Labels: {
          'com.docker.compose.project': project,
          'com.docker.compose.service': 'minio'
        }
      }
    };
    expect(() => assertService(inspected, project, 'minio')).not.toThrow();
    expect(() => assertService(inspected, 'auction_imaniprima', 'minio')).toThrow();
    expect(() => assertService(inspected, project, 'backend')).toThrow();
    expect(() => assertService({ ...inspected, State: { Running: false } }, project, 'minio')).toThrow();
  });
  it('creates new backup directories outside the repository without overwriting', () => {
    const temp = fs.realpathSync(os.tmpdir());
    const root = fs.realpathSync(fs.mkdtempSync(path.join(temp, 'auction-minio-backup-')));
    try {
      const first = backupDirectory(root);
      const second = backupDirectory(root);
      expect(first).not.toBe(second);
      expect(path.dirname(first)).toBe(fs.realpathSync(root));
      expect(() => backupDirectory(path.resolve(__dirname, '../../..'))).toThrow('outside the repository');
    } finally {
      expect(path.dirname(fs.realpathSync(root))).toBe(temp);
      expect(path.basename(root).startsWith('auction-minio-backup-')).toBe(true);
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
  it('hashes streamed content and counts bytes', async () => {
    expect(await digest([Buffer.from('a'), Buffer.from('bc')])).toEqual({
      bytes: 3,
      sha256: 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'
    });
  });
  it('paginates object listings and normalizes content metadata', async () => {
    const send = jest.fn(async (command) => {
      if (command instanceof ListBucketsCommand) return { Buckets: [{ Name: 'private' }] };
      if (command instanceof ListObjectsV2Command) {
        return command.input.ContinuationToken
          ? { Contents: [{ Key: 'a', Size: 3 }], IsTruncated: false }
          : { Contents: [{ Key: 'z', Size: 3 }], IsTruncated: true, NextContinuationToken: 'page2' };
      }
      expect(command).toBeInstanceOf(GetObjectCommand);
      return { Body: [Buffer.from('abc')], ContentType: 'application/pdf', Metadata: { z: '2', a: '1' } };
    });
    const result = await inventory({ send });
    expect(result.objects.map((entry) => entry.key)).toEqual(['a', 'z']);
    expect(result.objects[0]).toMatchObject({
      bytes: 3,
      contentType: 'application/pdf',
      metadata: { a: '1', z: '2' }
    });
    expect(send.mock.calls.filter(([command]) => command instanceof ListObjectsV2Command)).toHaveLength(2);
  });
  it('fails closed on incomplete pagination or an object size mismatch', async () => {
    const send = jest
      .fn()
      .mockResolvedValueOnce({ Buckets: [{ Name: 'private' }] })
      .mockResolvedValueOnce({ IsTruncated: true });
    await expect(inventory({ send })).rejects.toThrow('Incomplete object listing');
    send
      .mockReset()
      .mockResolvedValueOnce({ Buckets: [{ Name: 'private' }] })
      .mockResolvedValueOnce({ Contents: [{ Key: 'file', Size: 99 }] })
      .mockResolvedValueOnce({ Body: [Buffer.from('abc')] });
    await expect(inventory({ send })).rejects.toThrow();
  });
  it('does not disclose document identifiers on comparison failure', () => {
    expect(() => sameInventory({ objects: [{ key: 'confidential-document.pdf' }] }, { objects: [] })).toThrow(
      'Object inventory mismatch'
    );
    try {
      sameInventory({ key: 'confidential-document.pdf' }, {});
    } catch (error) {
      expect(error.message).not.toContain('confidential-document.pdf');
    }
  });
  it('only cleans up owned resources and continues cleanup after an ownership failure', () => {
    const id = randomUUID();
    const execute = jest.fn((args) => {
      if (args.includes('inspect')) {
        if (args[0] === 'inspect')
          return JSON.stringify([{ Config: { Labels: { 'auction.backup-restore-drill': 'foreign' } } }]);
        return JSON.stringify([{ Labels: { 'auction.backup-restore-drill': id }, Internal: true }]);
      }
      return '';
    });
    expect(() => cleanupOwned({ container: true, volume: true, network: true }, id, execute)).toThrow(
      'container'
    );
    expect(execute.mock.calls.some(([args]) => args[0] === 'stop')).toBe(false);
    expect(execute).toHaveBeenCalledWith(['volume', 'rm', `auction-restore-minio-${id}`]);
    expect(execute).toHaveBeenCalledWith(['network', 'rm', `auction-restore-minio-${id}`]);
  });
  it('refuses to delete an unowned volume or non-internal network', () => {
    const id = randomUUID();
    const execute = jest.fn((args) =>
      JSON.stringify([
        {
          Labels: {
            'auction.backup-restore-drill': args[0] === 'volume' ? 'foreign' : id
          },
          Internal: false
        }
      ])
    );
    expect(() => cleanupOwned({ volume: true, network: true }, id, execute)).toThrow('volume, network');
    expect(execute.mock.calls.some(([args]) => args.includes('rm'))).toBe(false);
  });
  it('attempts to restart the backend even when MinIO readiness fails', async () => {
    const labels = { 'com.docker.compose.project': project };
    const backend = {
      Id: 'backend',
      Config: { Labels: { ...labels, 'com.docker.compose.service': 'backend' } }
    };
    const minio = { Id: 'minio', Config: { Labels: { ...labels, 'com.docker.compose.service': 'minio' } } };
    const execute = jest.fn((args) =>
      args[0] === 'inspect' ? JSON.stringify([args[1] === 'minio' ? minio : backend]) : ''
    );
    const waitForReady = jest.fn().mockRejectedValue(new Error('Not ready'));
    await expect(restartSources([backend, minio], 'minio', execute, waitForReady)).rejects.toThrow('minio');
    expect(execute).toHaveBeenCalledWith(['start', 'backend']);
    expect(execute.mock.calls.filter(([args]) => args[0] === 'start').map(([args]) => args[1])).toEqual([
      'minio',
      'backend'
    ]);
  });
});
