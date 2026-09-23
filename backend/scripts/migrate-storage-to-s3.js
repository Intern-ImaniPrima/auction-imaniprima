const crypto = require('crypto');
const fs = require('fs/promises');
const path = require('path');
const dotenv = require('dotenv');

const backendRoot = path.resolve(__dirname, '..');

dotenv.config({ path: path.join(backendRoot, '.env') });

const { MANAGED_STORAGE_NAMESPACES } = require('../src/modules/storage-migration/storage-reference.service');

const CHECKPOINT_VERSION = 1;
const DEFAULT_STATE_DIRECTORY = path.join(backendRoot, '.storage-migration');
const DEFAULT_CHECKPOINT_PATH = path.join(DEFAULT_STATE_DIRECTORY, 'storage-to-s3.checkpoint.json');
const DEFAULT_REPORT_PATH = path.join(DEFAULT_STATE_DIRECTORY, 'latest-report.json');

function helpText() {
  return `Migrate database-referenced files from local storage to S3-compatible storage.

Usage:
  npm run storage:migrate:s3 -- [options]
  npm run storage:verify:s3 -- [options]

The command is a dry run by default. It never deletes local source files.

Options:
  --apply                    Upload and verify objects in destination storage
  --verify-cutover           Verify destination objects without changing storage
  --dry-run                  Inspect only (default)
  --overwrite                Replace destination objects whose checksum differs
  --namespace <name[,name]>  Restrict to: ${MANAGED_STORAGE_NAMESPACES.join(', ')}
  --limit <number>           Process at most this many referenced objects
  --checkpoint <path>        Override the resumable checkpoint path
  --report <path>            Override the JSON report path
  --reset-checkpoint         Remove the current checkpoint before starting
  --json                     Print the full report as JSON
  --help                     Show this help
`;
}

function splitArgument(argument) {
  const separatorIndex = argument.indexOf('=');

  if (separatorIndex === -1) {
    return { flag: argument, inlineValue: undefined };
  }

  return {
    flag: argument.slice(0, separatorIndex),
    inlineValue: argument.slice(separatorIndex + 1)
  };
}

function optionValue(argv, index, flag, inlineValue) {
  if (inlineValue !== undefined) {
    if (!inlineValue.trim()) throw new TypeError(`${flag} requires a value`);
    return { value: inlineValue, nextIndex: index };
  }

  const value = argv[index + 1];

  if (!value || value.startsWith('--')) {
    throw new TypeError(`${flag} requires a value`);
  }

  return { value, nextIndex: index + 1 };
}

function resolveOutputPath(value, label, cwd) {
  if (typeof value !== 'string' || !value.trim() || value.includes('\0')) {
    throw new TypeError(`${label} path is invalid`);
  }

  return path.resolve(cwd, value.trim());
}

function parseArguments(argv, { cwd = process.cwd() } = {}) {
  const options = {
    dryRun: true,
    verifyCutover: false,
    overwrite: false,
    namespaces: [],
    limit: null,
    checkpointPath: DEFAULT_CHECKPOINT_PATH,
    reportPath: DEFAULT_REPORT_PATH,
    resetCheckpoint: false,
    json: false,
    help: false
  };
  let explicitApply = false;
  let explicitDryRun = false;

  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];

    if (!argument.startsWith('--')) {
      throw new TypeError(`Unexpected positional argument: ${argument}`);
    }

    const { flag, inlineValue } = splitArgument(argument);

    switch (flag) {
      case '--apply':
        if (inlineValue !== undefined) throw new TypeError('--apply does not accept a value');
        explicitApply = true;
        options.dryRun = false;
        break;
      case '--dry-run':
        if (inlineValue !== undefined) throw new TypeError('--dry-run does not accept a value');
        explicitDryRun = true;
        options.dryRun = true;
        break;
      case '--verify-cutover':
        if (inlineValue !== undefined) {
          throw new TypeError('--verify-cutover does not accept a value');
        }
        options.verifyCutover = true;
        break;
      case '--overwrite':
        if (inlineValue !== undefined) throw new TypeError('--overwrite does not accept a value');
        options.overwrite = true;
        break;
      case '--namespace': {
        const resolved = optionValue(argv, index, flag, inlineValue);
        index = resolved.nextIndex;
        const requestedNamespaces = resolved.value
          .split(',')
          .map((value) => value.trim())
          .filter(Boolean);

        if (requestedNamespaces.length === 0) {
          throw new TypeError('--namespace requires at least one namespace');
        }

        for (const namespace of requestedNamespaces) {
          if (!MANAGED_STORAGE_NAMESPACES.includes(namespace)) {
            throw new TypeError(`Unsupported storage migration namespace: ${namespace}`);
          }

          options.namespaces.push(namespace);
        }
        break;
      }
      case '--limit': {
        const resolved = optionValue(argv, index, flag, inlineValue);
        index = resolved.nextIndex;
        const limit = Number(resolved.value);

        if (!Number.isInteger(limit) || limit < 1 || limit > 100_000) {
          throw new TypeError('--limit must be an integer between 1 and 100000');
        }

        options.limit = limit;
        break;
      }
      case '--checkpoint': {
        const resolved = optionValue(argv, index, flag, inlineValue);
        index = resolved.nextIndex;
        options.checkpointPath = resolveOutputPath(resolved.value, 'Checkpoint', cwd);
        break;
      }
      case '--report': {
        const resolved = optionValue(argv, index, flag, inlineValue);
        index = resolved.nextIndex;
        options.reportPath = resolveOutputPath(resolved.value, 'Report', cwd);
        break;
      }
      case '--reset-checkpoint':
        if (inlineValue !== undefined) {
          throw new TypeError('--reset-checkpoint does not accept a value');
        }
        options.resetCheckpoint = true;
        break;
      case '--json':
        if (inlineValue !== undefined) throw new TypeError('--json does not accept a value');
        options.json = true;
        break;
      case '--help':
        if (inlineValue !== undefined) throw new TypeError('--help does not accept a value');
        options.help = true;
        break;
      default:
        throw new TypeError(`Unknown option: ${flag}`);
    }
  }

  if (explicitApply && explicitDryRun) {
    throw new TypeError('--apply and --dry-run cannot be used together');
  }

  if (options.verifyCutover && explicitApply) {
    throw new TypeError('--verify-cutover cannot be combined with --apply');
  }

  if (options.verifyCutover && options.overwrite) {
    throw new TypeError('--verify-cutover cannot be combined with --overwrite');
  }

  if (options.verifyCutover && options.resetCheckpoint) {
    throw new TypeError('--verify-cutover cannot reset the checksum checkpoint');
  }

  options.namespaces = [...new Set(options.namespaces)].sort();

  if (path.resolve(options.checkpointPath) === path.resolve(options.reportPath)) {
    throw new TypeError('Checkpoint and report paths must be different');
  }

  return options;
}

function normalizedOptionalString(value) {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function createMigrationIdentity(config) {
  if (!normalizedOptionalString(config.uploadRoot)) {
    throw new TypeError('UPLOAD_ROOT is required for local storage migration');
  }

  if (!normalizedOptionalString(config.s3Bucket)) {
    throw new TypeError('S3_BUCKET is required for storage migration');
  }

  return {
    source: {
      provider: 'local',
      root: path.resolve(config.uploadRoot)
    },
    destination: {
      provider: 's3',
      bucket: config.s3Bucket.trim(),
      region: normalizedOptionalString(config.s3Region) || 'us-east-1',
      endpoint: normalizedOptionalString(config.s3Endpoint),
      forcePathStyle: config.s3ForcePathStyle === true
    }
  };
}

function emptyCheckpoint(identity) {
  return {
    version: CHECKPOINT_VERSION,
    identity,
    updatedAt: null,
    lastRun: null,
    objects: {}
  };
}

function sameIdentity(left, right) {
  return JSON.stringify(left) === JSON.stringify(right);
}

async function loadCheckpoint(filePath, identity, { destinationOnly = false } = {}) {
  let raw;

  try {
    raw = await fs.readFile(filePath, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return emptyCheckpoint(identity);
    throw error;
  }

  let parsed;

  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error(`Checkpoint is not valid JSON: ${filePath}`);
  }

  if (
    parsed?.version !== CHECKPOINT_VERSION ||
    !parsed.identity ||
    !parsed.objects ||
    typeof parsed.objects !== 'object' ||
    Array.isArray(parsed.objects)
  ) {
    throw new Error(`Checkpoint format is invalid: ${filePath}`);
  }

  const identityMatches = destinationOnly
    ? sameIdentity(parsed.identity.destination, identity.destination)
    : sameIdentity(parsed.identity, identity);

  if (!identityMatches) {
    throw new Error(
      destinationOnly
        ? 'Checkpoint belongs to a different destination storage configuration'
        : 'Checkpoint belongs to a different source or destination; use --reset-checkpoint after verifying the target'
    );
  }

  return parsed;
}

async function atomicWriteJson(filePath, value) {
  const directory = path.dirname(filePath);
  const temporaryPath = path.join(
    directory,
    `.${path.basename(filePath)}.${process.pid}.${crypto.randomUUID()}.tmp`
  );

  await fs.mkdir(directory, { recursive: true });

  try {
    await fs.writeFile(temporaryPath, `${JSON.stringify(value, null, 2)}\n`, {
      encoding: 'utf8',
      flag: 'wx'
    });
    await fs.rename(temporaryPath, filePath);
  } catch (error) {
    await fs.rm(temporaryPath, { force: true }).catch(() => undefined);
    throw error;
  }
}

async function acquireLock(filePath, now = () => new Date()) {
  const lockPath = `${filePath}.lock`;
  await fs.mkdir(path.dirname(lockPath), { recursive: true });

  let handle;

  try {
    handle = await fs.open(lockPath, 'wx');
  } catch (error) {
    if (error.code === 'EEXIST') {
      throw new Error(
        `Another storage migration may be running (${lockPath}); remove the lock only after confirming no process is active`
      );
    }

    throw error;
  }

  try {
    await handle.writeFile(
      `${JSON.stringify({ pid: process.pid, startedAt: now().toISOString() }, null, 2)}\n`
    );
  } catch (error) {
    await handle.close().catch(() => undefined);
    await fs.rm(lockPath, { force: true }).catch(() => undefined);
    throw error;
  }

  let released = false;

  return async function releaseLock() {
    if (released) return;
    released = true;
    await handle.close().catch(() => undefined);
    await fs.rm(lockPath, { force: true });
  };
}

function formatSummary(report, reportPath) {
  const totals = report.totals;

  if (report.mode === 'CUTOVER_VERIFY') {
    return [
      `Storage cutover verification: ${report.status}`,
      `Referenced objects selected: ${totals.selectedObjects}; remaining: ${totals.remainingObjects}`,
      `Verified: ${totals.verified}; without checksum baseline: ${totals.unbaselined}`,
      `Blocking issues: ${totals.missing + totals.sizeMismatches + totals.checksumMismatches + totals.baselineConflicts + totals.invalidBaselines + totals.failed + totals.invalidReferences}`,
      `Report: ${reportPath}`
    ].join('\n');
  }

  return [
    `Storage migration ${report.mode}: ${report.status}`,
    `Referenced objects selected: ${totals.selectedObjects}`,
    `Planned: ${totals.planned}; migrated: ${totals.migrated}; already present: ${totals.alreadyPresent}`,
    `Blocking issues: ${totals.missingSource + totals.conflicts + totals.sourceSizeMismatches + totals.destinationSizeMismatches + totals.failed + totals.invalidReferences}`,
    `Unreferenced local objects (not migrated): ${totals.sourceOrphans}`,
    `Report: ${reportPath}`
  ].join('\n');
}

function defaultRuntime({ verifyCutover = false } = {}) {
  const config = require('../src/config/env');
  const database = require('../src/config/prisma');
  const { createObjectStorage } = require('../src/utils/storage/object-storage');
  const { migrateStorage } = require('../src/modules/storage-migration/storage-migration.service');
  const {
    verifyStorageCutover
  } = require('../src/modules/storage-migration/storage-cutover-verification.service');

  return {
    config,
    database,
    migrateStorage,
    verifyStorageCutover,
    sourceStorage: verifyCutover
      ? null
      : createObjectStorage({
          ...config,
          storageProvider: 'local'
        }),
    destinationStorage: createObjectStorage({
      ...config,
      storageProvider: 's3'
    }),
    ownsDatabase: true
  };
}

async function execute(argv, dependencies = {}) {
  const options = parseArguments(argv, { cwd: dependencies.cwd || process.cwd() });
  const output = dependencies.output || console;

  if (options.help) {
    output.log(helpText());
    return { exitCode: 0, report: null };
  }

  const runtime = dependencies.runtime || defaultRuntime(options);
  const identity = createMigrationIdentity(runtime.config);
  const releaseLock = await acquireLock(options.checkpointPath, dependencies.now);

  try {
    if (options.resetCheckpoint) {
      await fs.rm(options.checkpointPath, { force: true });
    }

    const checkpointDocument = await loadCheckpoint(options.checkpointPath, identity, {
      destinationOnly: options.verifyCutover
    });
    const onCheckpoint = async (key, entry) => {
      checkpointDocument.objects[key] = entry;
      checkpointDocument.updatedAt = new Date().toISOString();
      await atomicWriteJson(options.checkpointPath, checkpointDocument);
    };
    const onProgress = options.json
      ? () => undefined
      : (event) => {
          if (event.phase === 'STARTED') {
            output.error(`[${event.index}/${event.total}] ${event.key}`);
          } else if (event.phase === 'FINISHED') {
            output.error(`  ${event.result.status}`);
          }
        };
    const sharedOperationOptions = {
      database: runtime.database,
      destinationStorage: runtime.destinationStorage,
      namespaces: options.namespaces.length > 0 ? options.namespaces : undefined,
      limit: options.limit,
      checkpoint: checkpointDocument.objects,
      onProgress,
      now: dependencies.now
    };
    const report = options.verifyCutover
      ? await runtime.verifyStorageCutover(sharedOperationOptions)
      : await runtime.migrateStorage({
          ...sharedOperationOptions,
          sourceStorage: runtime.sourceStorage,
          dryRun: options.dryRun,
          overwrite: options.overwrite,
          onCheckpoint
        });

    await atomicWriteJson(options.reportPath, report);

    if (!options.verifyCutover && !options.dryRun) {
      checkpointDocument.updatedAt = new Date().toISOString();
      checkpointDocument.lastRun = {
        status: report.status,
        completedAt: report.completedAt
      };
      await atomicWriteJson(options.checkpointPath, checkpointDocument);
    }

    if (options.json) {
      output.log(JSON.stringify(report, null, 2));
    } else {
      output.log(formatSummary(report, options.reportPath));
    }

    return {
      exitCode: ['READY', 'COMPLETED'].includes(report.status) ? 0 : 2,
      report
    };
  } finally {
    try {
      await releaseLock();
    } finally {
      if (runtime.ownsDatabase && typeof runtime.database?.$disconnect === 'function') {
        await runtime.database.$disconnect();
      }
    }
  }
}

async function main() {
  try {
    const result = await execute(process.argv.slice(2));
    process.exitCode = result.exitCode;
  } catch (error) {
    console.error(`Storage operation failed: ${error.message}`);
    process.exitCode = 1;
  }
}

if (require.main === module) {
  main();
}

module.exports = {
  acquireLock,
  atomicWriteJson,
  createMigrationIdentity,
  execute,
  helpText,
  loadCheckpoint,
  parseArguments
};
