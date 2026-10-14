const fs = require('node:fs/promises');
const path = require('node:path');
const dotenv = require('dotenv');
const { S3Client } = require('@aws-sdk/client-s3');
const {
  captureBaseline,
  reconcileStorage
} = require('../src/modules/storage-migration/storage-reconciliation.service');
const {
  verifyStorageAccess
} = require('../src/modules/storage-migration/storage-access-verification.service');

const reportRoot = path.resolve(__dirname, '../test-results/storage-reconciliation');

function storageConfig(config) {
  const rawEndpoint = config.S3_ENDPOINT || config.S3_PUBLIC_ENDPOINT;
  const url = new URL(rawEndpoint);
  const loopback = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
  if (
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    url.pathname !== '/' ||
    (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback))
  ) {
    throw new Error('Storage endpoint requires HTTPS, except explicit local loopback.');
  }
  if (!/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(config.S3_BUCKET || '')) throw new Error('Invalid bucket.');
  if (config.S3_FORCE_PATH_STYLE !== undefined && !['true', 'false'].includes(config.S3_FORCE_PATH_STYLE)) {
    throw new Error('Invalid path-style setting.');
  }
  const explicit = config.S3_ACCESS_KEY_ID !== undefined || config.S3_SECRET_ACCESS_KEY !== undefined;
  const accessKeyId = explicit ? config.S3_ACCESS_KEY_ID : config.S3_RUNTIME_ACCESS_KEY_ID;
  const secretAccessKey = explicit ? config.S3_SECRET_ACCESS_KEY : config.S3_RUNTIME_SECRET_ACCESS_KEY;
  if (!accessKeyId || !secretAccessKey)
    throw new Error(
      'Explicit storage credentials are required; root credentials are not selected automatically.'
    );
  return {
    identity: { endpoint: url.origin, bucket: config.S3_BUCKET, region: config.S3_REGION || 'us-east-1' },
    options: {
      endpoint: url.origin,
      region: config.S3_REGION || 'us-east-1',
      forcePathStyle: config.S3_FORCE_PATH_STYLE === 'true' || (!config.S3_FORCE_PATH_STYLE && loopback),
      credentials: {
        accessKeyId,
        secretAccessKey,
        ...(config.S3_SESSION_TOKEN ? { sessionToken: config.S3_SESSION_TOKEN } : {})
      },
      requestHandler: { connectionTimeout: 5000, requestTimeout: 30000 },
      maxAttempts: 2
    }
  };
}

function parseArguments(argv) {
  const options = { mode: argv[0], verifySource: false };
  if (!['--capture', '--compare', '--check-access'].includes(options.mode))
    throw new Error('Choose --capture, --compare or --check-access.');
  for (let index = 1; index < argv.length; index += 1) {
    const flag = argv[index];
    if (flag === '--verify-source' && !options.verifySource) {
      options.verifySource = true;
      continue;
    }
    const field = { '--env': 'env', '--manifest': 'manifest', '--report': 'report' }[flag];
    const value = argv[++index];
    if (!field || options[field] || !value || value.startsWith('--'))
      throw new Error('Invalid command options.');
    options[field] = path.resolve(value);
  }
  if (
    !options.env ||
    !options.manifest ||
    (options.mode !== '--capture' && !options.report) ||
    (options.mode === '--capture' && (options.report || options.verifySource))
  )
    throw new Error('Required command options are missing or incompatible.');
  for (const output of options.mode === '--capture' ? [options.manifest] : [options.report]) {
    const relative = path.relative(reportRoot, output);
    if (
      !relative ||
      relative.startsWith('..') ||
      path.isAbsolute(relative) ||
      path.extname(output) !== '.json'
    ) {
      throw new Error('Write reports only to backend/test-results/storage-reconciliation/*.json.');
    }
  }
  if (
    new Set([options.env, options.manifest, options.report].filter(Boolean)).size !== (options.report ? 3 : 2)
  ) {
    throw new Error('Environment, manifest and report paths must differ.');
  }
  return options;
}

async function execute(argv, { output = console } = {}) {
  const options = parseArguments(argv);
  if (process.env.NODE_TLS_REJECT_UNAUTHORIZED === '0') {
    throw new Error('TLS certificate verification must remain enabled.');
  }
  const config = storageConfig(dotenv.parse(await fs.readFile(options.env)));
  const destination = options.mode === '--capture' ? options.manifest : options.report;
  await fs.mkdir(path.dirname(destination), { recursive: true });
  // Exclusive creation prevents replacing a baseline, report, or existing credential file.
  const handle = await fs.open(destination, 'wx', 0o600);
  const client = new S3Client(config.options);
  let completed = false;
  try {
    const result =
      options.mode === '--capture'
        ? await captureBaseline({ client, identity: config.identity })
        : await (options.mode === '--check-access' ? verifyStorageAccess : reconcileStorage)({
            client,
            identity: config.identity,
            baseline: JSON.parse(await fs.readFile(options.manifest, 'utf8')),
            verifySource: options.verifySource
          });
    await handle.writeFile(`${JSON.stringify(result, null, 2)}\n`);
    completed = true;
    output.log(
      options.mode === '--capture'
        ? `S3_BASELINE=CAPTURED OBJECTS=${result.objects.length}`
        : `${options.mode === '--check-access' ? 'S3_ACCESS' : 'S3_RECONCILIATION'}=${result.status} MODE=${result.mode} VERIFIED=${result.verified} BLOCKING=${result.blocking}`
    );
    return ['BLOCKED', 'PARTIAL_SCOPE'].includes(result.status) ? 2 : 0;
  } finally {
    client.destroy();
    await handle.close();
    if (!completed) await fs.unlink(destination);
  }
}

if (require.main === module) {
  execute(process.argv.slice(2))
    .then((code) => {
      process.exitCode = code;
    })
    .catch(() => {
      console.error(
        'S3_RECONCILIATION=FAILED; details suppressed to protect credentials and object names. Check configuration, connectivity, permissions and source stability.'
      );
      process.exitCode = 1;
    });
}

module.exports = { execute, parseArguments, storageConfig };
