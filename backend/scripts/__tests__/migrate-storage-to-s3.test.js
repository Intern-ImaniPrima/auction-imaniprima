const fs = require('fs/promises');
const os = require('os');
const path = require('path');

const {
  acquireLock,
  atomicWriteJson,
  createMigrationIdentity,
  execute,
  loadCheckpoint,
  parseArguments
} = require('../migrate-storage-to-s3');

describe('Storage migration CLI', () => {
  let temporaryDirectory;

  beforeEach(async () => {
    temporaryDirectory = await fs.mkdtemp(path.join(os.tmpdir(), 'storage-migration-cli-'));
  });

  afterEach(async () => {
    await fs.rm(temporaryDirectory, { recursive: true, force: true });
  });

  it('defaults to a non-destructive dry run and parses restricted apply options', () => {
    const defaults = parseArguments([], { cwd: temporaryDirectory });
    expect(defaults).toEqual(
      expect.objectContaining({
        dryRun: true,
        verifyCutover: false,
        overwrite: false,
        namespaces: [],
        limit: null
      })
    );

    const options = parseArguments(
      [
        '--apply',
        '--overwrite',
        '--namespace=listings,verifications',
        '--namespace',
        'listings',
        '--limit=25',
        '--checkpoint',
        'state/checkpoint.json',
        '--report=state/report.json'
      ],
      { cwd: temporaryDirectory }
    );

    expect(options).toEqual(
      expect.objectContaining({
        dryRun: false,
        overwrite: true,
        namespaces: ['listings', 'verifications'],
        limit: 25,
        checkpointPath: path.join(temporaryDirectory, 'state', 'checkpoint.json'),
        reportPath: path.join(temporaryDirectory, 'state', 'report.json')
      })
    );
  });

  it('rejects ambiguous modes, unknown namespaces, and shared state paths', () => {
    expect(() => parseArguments(['--apply', '--dry-run'])).toThrow(
      '--apply and --dry-run cannot be used together'
    );
    expect(() => parseArguments(['--namespace=unknown'])).toThrow(
      'Unsupported storage migration namespace: unknown'
    );
    expect(() => parseArguments(['--verify-cutover', '--apply'])).toThrow(
      '--verify-cutover cannot be combined with --apply'
    );
    expect(() => parseArguments(['--verify-cutover', '--overwrite'])).toThrow(
      '--verify-cutover cannot be combined with --overwrite'
    );
    expect(() => parseArguments(['--verify-cutover', '--reset-checkpoint'])).toThrow(
      '--verify-cutover cannot reset the checksum checkpoint'
    );
    expect(() =>
      parseArguments(['--checkpoint=state.json', '--report=state.json'], {
        cwd: temporaryDirectory
      })
    ).toThrow('Checkpoint and report paths must be different');
  });

  it('writes JSON atomically and prevents concurrent use of one checkpoint', async () => {
    const statePath = path.join(temporaryDirectory, 'nested', 'state.json');
    await atomicWriteJson(statePath, { version: 1 });
    await atomicWriteJson(statePath, { version: 2 });

    await expect(fs.readFile(statePath, 'utf8')).resolves.toBe(
      `${JSON.stringify({ version: 2 }, null, 2)}\n`
    );
    await expect(fs.readdir(path.dirname(statePath))).resolves.toEqual(['state.json']);

    const release = await acquireLock(statePath, () => new Date('2026-08-12T05:00:00.000Z'));
    await expect(acquireLock(statePath)).rejects.toThrow('Another storage migration may be running');
    await release();
    const secondRelease = await acquireLock(statePath);
    await secondRelease();
  });

  it('rejects checkpoints created for a different destination', async () => {
    const checkpointPath = path.join(temporaryDirectory, 'checkpoint.json');
    const identity = createMigrationIdentity({
      uploadRoot: path.join(temporaryDirectory, 'uploads'),
      s3Bucket: 'first-bucket',
      s3Region: 'us-east-1',
      s3Endpoint: 'http://localhost:9000',
      s3ForcePathStyle: true
    });
    await atomicWriteJson(checkpointPath, {
      version: 1,
      identity,
      updatedAt: null,
      lastRun: null,
      objects: {}
    });
    const otherIdentity = {
      ...identity,
      destination: {
        ...identity.destination,
        bucket: 'other-bucket'
      }
    };

    await expect(loadCheckpoint(checkpointPath, otherIdentity)).rejects.toThrow(
      'Checkpoint belongs to a different source or destination'
    );

    const movedSourceIdentity = {
      ...identity,
      source: {
        ...identity.source,
        root: path.join(temporaryDirectory, 'moved-uploads')
      }
    };
    await expect(
      loadCheckpoint(checkpointPath, movedSourceIdentity, { destinationOnly: true })
    ).resolves.toEqual(expect.objectContaining({ identity }));
    await expect(loadCheckpoint(checkpointPath, otherIdentity, { destinationOnly: true })).rejects.toThrow(
      'Checkpoint belongs to a different destination storage configuration'
    );
  });

  it('persists reports and verified checkpoints when apply mode completes', async () => {
    const checkpointPath = path.join(temporaryDirectory, 'checkpoint.json');
    const reportPath = path.join(temporaryDirectory, 'report.json');
    const output = {
      log: jest.fn(),
      error: jest.fn()
    };
    const report = {
      mode: 'APPLY',
      status: 'COMPLETED',
      completedAt: '2026-08-12T06:00:00.000Z',
      totals: {
        selectedObjects: 1,
        planned: 0,
        migrated: 1,
        alreadyPresent: 0,
        missingSource: 0,
        conflicts: 0,
        sourceSizeMismatches: 0,
        destinationSizeMismatches: 0,
        failed: 0,
        invalidReferences: 0,
        sourceOrphans: 0
      }
    };
    const migrateStorage = jest.fn(async ({ onCheckpoint, onProgress }) => {
      onProgress({ phase: 'STARTED', index: 1, total: 1, key: 'listings/image.webp' });
      await onCheckpoint('listings/image.webp', {
        storageUrl: 'storage://listings/image.webp',
        status: 'MIGRATED',
        sizeBytes: 5,
        checksumSha256: 'checksum',
        sourceModifiedAt: '2026-08-12T05:00:00.000Z',
        verifiedAt: '2026-08-12T06:00:00.000Z'
      });
      onProgress({
        phase: 'FINISHED',
        result: { status: 'MIGRATED' }
      });
      return report;
    });
    const runtime = {
      config: {
        uploadRoot: path.join(temporaryDirectory, 'uploads'),
        s3Bucket: 'auction-files',
        s3Region: 'us-east-1',
        s3Endpoint: 'http://localhost:9000',
        s3ForcePathStyle: true
      },
      database: {},
      sourceStorage: { providerName: 'local' },
      destinationStorage: { providerName: 's3' },
      migrateStorage,
      ownsDatabase: false
    };

    const result = await execute(['--apply', `--checkpoint=${checkpointPath}`, `--report=${reportPath}`], {
      runtime,
      output,
      cwd: temporaryDirectory
    });

    expect(result).toEqual({ exitCode: 0, report });
    expect(JSON.parse(await fs.readFile(reportPath, 'utf8'))).toEqual(report);
    const checkpoint = JSON.parse(await fs.readFile(checkpointPath, 'utf8'));
    expect(checkpoint.objects['listings/image.webp']).toEqual(
      expect.objectContaining({ status: 'MIGRATED', checksumSha256: 'checksum' })
    );
    expect(checkpoint.lastRun).toEqual({
      status: 'COMPLETED',
      completedAt: report.completedAt
    });
    await expect(fs.access(`${checkpointPath}.lock`)).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('runs read-only cutover verification without creating a checkpoint', async () => {
    const checkpointPath = path.join(temporaryDirectory, 'verify-checkpoint.json');
    const reportPath = path.join(temporaryDirectory, 'verify-report.json');
    const output = {
      log: jest.fn(),
      error: jest.fn()
    };
    const report = {
      mode: 'CUTOVER_VERIFY',
      status: 'READY',
      ready: true,
      completedAt: '2026-08-12T07:00:00.000Z',
      totals: {
        selectedObjects: 1,
        remainingObjects: 0,
        verified: 1,
        unbaselined: 0,
        missing: 0,
        sizeMismatches: 0,
        checksumMismatches: 0,
        baselineConflicts: 0,
        invalidBaselines: 0,
        failed: 0,
        invalidReferences: 0
      }
    };
    const verifyStorageCutover = jest.fn().mockResolvedValue(report);
    const migrateStorage = jest.fn();
    const runtime = {
      config: {
        uploadRoot: path.join(temporaryDirectory, 'uploads'),
        s3Bucket: 'auction-files',
        s3Region: 'us-east-1',
        s3Endpoint: 'http://localhost:9000',
        s3ForcePathStyle: true
      },
      database: {},
      sourceStorage: null,
      destinationStorage: { providerName: 's3' },
      migrateStorage,
      verifyStorageCutover,
      ownsDatabase: false
    };

    const result = await execute(
      ['--verify-cutover', `--checkpoint=${checkpointPath}`, `--report=${reportPath}`],
      { runtime, output, cwd: temporaryDirectory }
    );

    expect(result).toEqual({ exitCode: 0, report });
    expect(verifyStorageCutover).toHaveBeenCalledWith(
      expect.objectContaining({
        database: runtime.database,
        destinationStorage: runtime.destinationStorage,
        checkpoint: {}
      })
    );
    expect(migrateStorage).not.toHaveBeenCalled();
    await expect(fs.access(checkpointPath)).rejects.toMatchObject({ code: 'ENOENT' });
    expect(JSON.parse(await fs.readFile(reportPath, 'utf8'))).toEqual(report);
  });
});
