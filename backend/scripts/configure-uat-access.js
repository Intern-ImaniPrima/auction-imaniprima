const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { randomBytes, randomUUID } = require('node:crypto');
const { spawnSync } = require('node:child_process');
const dotenv = require('dotenv');
const { PrismaClient } = require('@prisma/client');
const {
  CreateBucketCommand,
  DeleteObjectCommand,
  GetBucketPolicyCommand,
  GetObjectCommand,
  ListBucketsCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client
} = require('@aws-sdk/client-s3');
const { getSignedUrl } = require('@aws-sdk/s3-request-presigner');

const root = path.resolve(__dirname, '../..');
const project = 'auction_imaniprima_uat';
const generatedKeys = [
  'DB_RUNTIME_PASSWORD',
  'DB_MIGRATION_PASSWORD',
  'S3_RUNTIME_ACCESS_KEY_ID',
  'S3_RUNTIME_SECRET_ACCESS_KEY'
];
const compose = [
  'compose',
  '-p',
  project,
  '--env-file',
  '.env.uat',
  '-f',
  'docker-compose.yml',
  '-f',
  'docker-compose.uat.yml'
];
const mcImage = 'auction_imaniprima-mc:2025.08.13-go1.27.2-patched';

function validateConfig(config, requireRuntime = true) {
  if (
    config.COMPOSE_PROJECT_NAME !== project ||
    config.POSTGRES_DB !== project ||
    config.POSTGRES_USER !== 'auction_uat' ||
    config.POSTGRES_PORT !== '5435' ||
    config.S3_BUCKET !== 'auction-imaniprima-uat' ||
    config.FRONTEND_PORT !== '4402' ||
    !config.POSTGRES_PASSWORD ||
    !config.MINIO_ROOT_PASSWORD
  ) {
    throw new Error('Access provisioning requires the dedicated local UAT configuration.');
  }
  if (!requireRuntime) return;
  for (const key of ['DB_RUNTIME_PASSWORD', 'DB_MIGRATION_PASSWORD', 'S3_RUNTIME_SECRET_ACCESS_KEY']) {
    if (!/^[a-f0-9]{64}$/.test(config[key] || '')) throw new Error(`Invalid generated credential: ${key}.`);
  }
  if (!/^uatapp[a-f0-9]{16}$/.test(config.S3_RUNTIME_ACCESS_KEY_ID || ''))
    throw new Error('Invalid runtime storage identity.');
  const secrets = [
    config.POSTGRES_PASSWORD,
    config.MINIO_ROOT_PASSWORD,
    config.DB_RUNTIME_PASSWORD,
    config.DB_MIGRATION_PASSWORD,
    config.S3_RUNTIME_SECRET_ACCESS_KEY
  ];
  if (
    new Set(secrets).size !== secrets.length ||
    config.S3_RUNTIME_ACCESS_KEY_ID === config.MINIO_ROOT_USER
  ) {
    throw new Error('Administration, migration and runtime credentials must be distinct.');
  }
}

function storagePolicy(bucket) {
  if (!/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(bucket)) throw new Error('Invalid storage bucket.');
  return {
    Version: '2012-10-17',
    Statement: [
      {
        Effect: 'Allow',
        Action: ['s3:GetBucketLocation', 's3:ListBucket'],
        Resource: [`arn:aws:s3:::${bucket}`]
      },
      {
        Effect: 'Allow',
        Action: ['s3:GetObject', 's3:PutObject', 's3:DeleteObject'],
        Resource: ['listings', 'verifications', 'fulfillment-evidence'].map(
          (prefix) => `arn:aws:s3:::${bucket}/${prefix}/*`
        )
      }
    ]
  };
}

function readConfig() {
  return dotenv.parse(fs.readFileSync(path.join(root, '.env.uat')));
}

function prepare() {
  const filename = path.join(root, '.env.uat');
  const original = fs.readFileSync(filename, 'utf8');
  const config = dotenv.parse(original);
  validateConfig(config, false);
  const present = generatedKeys.filter((key) => Object.hasOwn(config, key));
  if (present.length && present.length !== generatedKeys.length) {
    throw new Error('Partial credential configuration; review locally instead of rotating automatically.');
  }
  if (!present.length) {
    Object.assign(config, {
      DB_RUNTIME_PASSWORD: randomBytes(32).toString('hex'),
      DB_MIGRATION_PASSWORD: randomBytes(32).toString('hex'),
      S3_RUNTIME_ACCESS_KEY_ID: `uatapp${randomBytes(8).toString('hex')}`,
      S3_RUNTIME_SECRET_ACCESS_KEY: randomBytes(32).toString('hex')
    });
    validateConfig(config);
    const appended = generatedKeys.map((key) => `${key}=${config[key]}`).join('\n');
    fs.writeFileSync(
      filename,
      `${original.trimEnd()}\n\n# Generated least-privilege UAT identities; do not commit.\n${appended}\n`,
      { mode: 0o600 }
    );
  }
  validateConfig(config);
  const directory = path.join(root, 'backend/test-results/uat-access');
  fs.mkdirSync(directory, { recursive: true });
  fs.writeFileSync(
    path.join(directory, 'runtime-policy.json'),
    JSON.stringify(storagePolicy(config.S3_BUCKET), null, 2)
  );
  console.log('UAT_ACCESS_CONFIG_READY (credentials retained locally; values not printed)');
}

function docker(args, config, step, options = {}) {
  const result = spawnSync('docker', args, {
    cwd: root,
    encoding: 'utf8',
    timeout: 120000,
    maxBuffer: 4 * 1024 * 1024,
    env: { ...process.env, ...config },
    ...options
  });
  if (result.error || result.status !== 0)
    throw new Error(`UAT access step failed: ${step}; command output suppressed to protect credentials.`);
  return result.stdout;
}

function assertContainer(service, config) {
  const ids = docker([...compose, 'ps', '-q', service], config, `identify ${service}`)
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  assert.equal(ids.length, 1, 'Exactly one running UAT service is required.');
  const inspected = JSON.parse(docker(['inspect', ids[0]], config, `inspect ${service}`))[0];
  assert.equal(inspected.Config.Labels['com.docker.compose.project'], project);
  assert.equal(inspected.Config.Labels['com.docker.compose.service'], service);
  assert.ok(inspected.State.Running);
  return inspected;
}

async function apply() {
  const config = readConfig();
  validateConfig(config);
  for (const service of ['postgres', 'minio', 'backend']) assertContainer(service, config);
  for (const [service, step] of [
    ['db-access-init', 'database bootstrap'],
    ['minio-init', 'storage policy'],
    ['migrate', 'migration with non-superuser'],
    ['db-runtime-grants', 'post-migration grants']
  ]) {
    docker([...compose, 'run', '--rm', '--no-deps', service], config, step);
    console.log(`UAT_ACCESS_STEP=PASS ${step}`);
  }
  docker([...compose, 'up', '-d', '--no-build', '--no-deps', 'backend'], config, 'runtime cutover');
  let ready = false;
  for (let attempt = 0; attempt < 40; attempt += 1) {
    try {
      const response = await fetch('http://127.0.0.1:4402/api/v1/health/ready', {
        signal: AbortSignal.timeout(3000)
      });
      if (response.ok && (await response.json()).data.status === 'ready') {
        ready = true;
        break;
      }
    } catch (_error) {
      /* DNS recovery and readiness may lag a container replacement. */
    }
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  assert.ok(ready, 'UAT runtime cutover did not become ready; inspect locally before continuing.');
  await verify();
}

function databaseUrl(config, role) {
  assert.ok(['auction_uat_runtime', 'auction_uat_migrator'].includes(role), 'Unsupported database identity.');
  const password = role === 'auction_uat_runtime' ? config.DB_RUNTIME_PASSWORD : config.DB_MIGRATION_PASSWORD;
  return `postgresql://${role}:${encodeURIComponent(password)}@127.0.0.1:5435/${project}?schema=public`;
}

function adminDeniedResult(result) {
  if (result.error || result.status === null) return false;
  try {
    const payload = JSON.parse(result.stdout);
    // This mc release can emit an error JSON object with exit status zero.
    return (
      payload.status === 'error' &&
      typeof payload.error === 'string' &&
      /^access denied\.?$/i.test(payload.error)
    );
  } catch (_error) {
    return false;
  }
}

async function deniedDatabase(database, sql) {
  let denial = false;
  try {
    await database.$transaction(async (tx) => {
      await tx.$executeRawUnsafe(sql);
      throw new Error('Unexpected permission; rollback the probe.');
    });
  } catch (error) {
    denial = error.meta?.code === '42501';
  }
  assert.ok(denial, 'Database negative probe did not return permission denied.');
}

async function deniedStorage(storage, command) {
  let denial = false;
  try {
    await storage.send(command);
  } catch (error) {
    denial = error.$metadata?.httpStatusCode === 403 && error.name === 'AccessDenied';
  }
  assert.ok(denial, `Storage negative probe did not return AccessDenied (${command.constructor.name}).`);
}

async function cleanupObjects(storage, bucket, keys) {
  let failures = 0;
  for (const key of keys) {
    try {
      await storage.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
    } catch (_error) {
      failures += 1;
    }
  }
  if (failures) throw new Error('Temporary storage probe cleanup failed; inspect locally.');
}

async function verify() {
  const config = readConfig();
  validateConfig(config);
  const backend = assertContainer('backend', config);
  const environment = Object.fromEntries(
    backend.Config.Env.map((entry) => {
      const index = entry.indexOf('=');
      return [entry.slice(0, index), entry.slice(index + 1)];
    })
  );
  const url = new URL(environment.DATABASE_URL);
  assert.ok(
    url.username === 'auction_uat_runtime' && url.hostname === 'postgres' && url.pathname === `/${project}`,
    'Backend must use the UAT runtime identity.'
  );
  assert.ok(
    environment.S3_ACCESS_KEY_ID === config.S3_RUNTIME_ACCESS_KEY_ID &&
      environment.S3_SECRET_ACCESS_KEY === config.S3_RUNTIME_SECRET_ACCESS_KEY,
    'Backend must use restricted storage credentials.'
  );
  assert.ok(
    !Object.values(environment).some((value) =>
      [config.POSTGRES_PASSWORD, config.MINIO_ROOT_PASSWORD, config.DB_MIGRATION_PASSWORD].some((secret) =>
        value.includes(secret)
      )
    ),
    'Administrative credentials must not be injected into the runtime.'
  );
  const runtime = new PrismaClient({ datasourceUrl: databaseUrl(config, 'auction_uat_runtime') });
  const migrator = new PrismaClient({ datasourceUrl: databaseUrl(config, 'auction_uat_migrator') });
  const storage = new S3Client({
    endpoint: 'http://127.0.0.1:9100',
    region: 'us-east-1',
    forcePathStyle: true,
    credentials: {
      accessKeyId: config.S3_RUNTIME_ACCESS_KEY_ID,
      secretAccessKey: config.S3_RUNTIME_SECRET_ACCESS_KEY
    },
    maxAttempts: 1,
    requestHandler: { connectionTimeout: 3000, requestTimeout: 10000 }
  });
  const id = randomUUID();
  const table = `_access_probe_${id.replaceAll('-', '')}`;
  const objectKeys = ['listings', 'verifications', 'fulfillment-evidence'].map(
    (prefix) => `${prefix}/access-probe/${id}.txt`
  );
  const checks = [];
  let tableCreated = false;
  const createdObjects = [];
  try {
    const [role] = await runtime.$queryRaw`SELECT current_user AS name, rolsuper, rolcreatedb, rolcreaterole,
      rolreplication, rolbypassrls FROM pg_roles WHERE rolname=current_user`;
    assert.ok(
      role.name === 'auction_uat_runtime' &&
        !role.rolsuper &&
        !role.rolcreatedb &&
        !role.rolcreaterole &&
        !role.rolreplication &&
        !role.rolbypassrls
    );
    const [migrationRole] =
      await migrator.$queryRaw`SELECT rolsuper, rolcreatedb, rolcreaterole FROM pg_roles WHERE rolname=current_user`;
    assert.ok(!migrationRole.rolsuper && !migrationRole.rolcreatedb && !migrationRole.rolcreaterole);
    await runtime.$queryRaw`SELECT id FROM users LIMIT 1`;
    checks.push('runtime/migration non-superuser; application reads');
    await migrator.$executeRawUnsafe(
      `CREATE TABLE public.${table} (id uuid PRIMARY KEY, value text NOT NULL)`
    );
    tableCreated = true;
    await runtime.$transaction(async (tx) => {
      await tx.$executeRawUnsafe(`INSERT INTO public.${table} VALUES ('${id}', 'before')`);
      await tx.$queryRawUnsafe(`SELECT id FROM public.${table} FOR UPDATE`);
      await tx.$executeRawUnsafe(`UPDATE public.${table} SET value='after' WHERE id='${id}'`);
      const rows = await tx.$queryRawUnsafe(`SELECT value FROM public.${table}`);
      assert.equal(rows[0].value, 'after');
      await tx.$executeRawUnsafe(`DELETE FROM public.${table}`);
    });
    checks.push('default grants on new migration table; transactional CRUD and row locking');
    for (const sql of [
      `CREATE TABLE public.${table}_denied (id integer)`,
      `ALTER TABLE public.${table} ADD COLUMN denied integer`,
      `DROP TABLE public.${table}`,
      `TRUNCATE public.${table}`,
      'CREATE TEMP TABLE denied_access (id integer)',
      'SET ROLE auction_uat_migrator',
      `CREATE ROLE access_denied_${id.replaceAll('-', '')}`,
      'SELECT * FROM public._prisma_migrations',
      'UPDATE public.audit_logs SET action=action WHERE false',
      'DELETE FROM public.audit_logs WHERE false',
      "SELECT pg_read_file('/etc/passwd')"
    ])
      await deniedDatabase(runtime, sql);
    checks.push(
      'DDL/truncate/temp/role escalation/migration metadata/audit mutation/server file reads denied'
    );
    await storage.send(new ListObjectsV2Command({ Bucket: config.S3_BUCKET, MaxKeys: 1 }));
    for (const objectKey of objectKeys) {
      await storage.send(
        new PutObjectCommand({
          Bucket: config.S3_BUCKET,
          Key: objectKey,
          Body: 'least-privilege-probe',
          ContentType: 'text/plain'
        })
      );
      createdObjects.push(objectKey);
      const command = new GetObjectCommand({ Bucket: config.S3_BUCKET, Key: objectKey });
      const object = await storage.send(command);
      assert.equal(await object.Body.transformToString(), 'least-privilege-probe');
      const signedUrl = await getSignedUrl(storage, command, { expiresIn: 60 });
      const download = await fetch(signedUrl, { signal: AbortSignal.timeout(5000) });
      assert.ok(download.ok, 'Signed download with runtime credentials must succeed.');
      assert.equal(await download.text(), 'least-privilege-probe');
      const anonymous = await fetch(`http://127.0.0.1:9100/${config.S3_BUCKET}/${objectKey}`, {
        signal: AbortSignal.timeout(5000)
      });
      assert.equal(anonymous.status, 403, 'Object namespaces must remain private.');
      await anonymous.body?.cancel();
    }
    checks.push('all three managed namespaces upload/download/signing; anonymous reads denied');
    for (const command of [
      new ListObjectsV2Command({ Bucket: 'auction-unrelated-bucket' }),
      new GetBucketPolicyCommand({ Bucket: config.S3_BUCKET }),
      new GetObjectCommand({ Bucket: config.S3_BUCKET, Key: `unmanaged/${id}.txt` }),
      new PutObjectCommand({
        Bucket: config.S3_BUCKET,
        Key: `unmanaged/${id}.txt`,
        Body: 'must-not-be-written'
      }),
      new DeleteObjectCommand({ Bucket: config.S3_BUCKET, Key: `unmanaged/${id}.txt` }),
      new CreateBucketCommand({ Bucket: `denied-${id}` })
    ])
      await deniedStorage(storage, command);
    checks.push('foreign bucket/policy inspection/unmanaged keys/bucket creation denied');
    // MinIO may return only authorized buckets instead of denying ListBuckets outright.
    const visible = await storage.send(new ListBucketsCommand({}));
    assert.ok(
      (visible.Buckets || []).every((bucket) => bucket.Name === config.S3_BUCKET),
      'Runtime must not discover foreign buckets.'
    );
    const network = JSON.parse(
      docker(['network', 'inspect', `${project}_default`], config, 'inspect storage network')
    )[0];
    assert.equal(network.Labels['com.docker.compose.project'], project);
    const cliImage = JSON.parse(docker(['image', 'inspect', mcImage], config, 'inspect storage client'))[0];
    assert.ok(/^sha256:[a-f0-9]{64}$/.test(cliImage.Id));
    assert.equal(cliImage.Config.User, '10001:10001');
    assert.equal(cliImage.Config.Labels['imani.mc.compiler'], 'go1.27.2');
    assert.equal(
      cliImage.Config.Labels['org.opencontainers.image.revision'],
      '7394ce0dd2a80935aded936b09fa12cbb3cb8096'
    );
    const adminProbe = spawnSync(
      'docker',
      [
        'run',
        '--rm',
        '--pull=never',
        '--network',
        `${project}_default`,
        '--read-only',
        '--cap-drop',
        'ALL',
        '--security-opt',
        'no-new-privileges:true',
        '--tmpfs',
        '/tmp',
        '-e',
        'MC_HOST_probe',
        '-e',
        'MC_CONFIG_DIR=/tmp/mc',
        '--entrypoint',
        'mc',
        cliImage.Id,
        '--json',
        'admin',
        'info',
        'probe'
      ],
      {
        encoding: 'utf8',
        timeout: 15000,
        env: {
          ...process.env,
          MC_HOST_probe: `http://${config.S3_RUNTIME_ACCESS_KEY_ID}:${config.S3_RUNTIME_SECRET_ACCESS_KEY}@minio:9000`
        }
      }
    );
    assert.ok(adminDeniedResult(adminProbe), 'Runtime MinIO administrative access must be denied.');
    checks.push('bucket discovery filtered; MinIO administrative API denied');
  } finally {
    try {
      await cleanupObjects(storage, config.S3_BUCKET, createdObjects);
    } finally {
      storage.destroy();
      try {
        if (tableCreated) await migrator.$executeRawUnsafe(`DROP TABLE public.${table}`);
      } finally {
        await runtime.$disconnect();
        await migrator.$disconnect();
      }
    }
  }
  checks.push('temporary table and storage probe cleanup');
  const report = {
    checkedAt: new Date().toISOString(),
    project,
    runtimeDatabaseRole: 'auction_uat_runtime',
    migrationDatabaseRole: 'auction_uat_migrator',
    checks,
    status: 'PASS'
  };
  const directory = path.join(root, 'backend/test-results/uat-access');
  fs.mkdirSync(directory, { recursive: true });
  fs.writeFileSync(path.join(directory, `${id}.json`), JSON.stringify(report, null, 2));
  console.log(`UAT_LEAST_PRIVILEGE=PASS CHECK_GROUPS=${checks.length}`);
}

if (require.main === module) {
  const action = process.argv[2];
  Promise.resolve()
    .then(() => {
      if (action === '--prepare') return prepare();
      if (action === '--apply') return apply();
      if (action === '--verify') return verify();
      throw new Error('Use --prepare, --apply or --verify.');
    })
    .catch((error) => {
      // SDK/Prisma diagnostics can contain connection strings; do not forward raw error objects.
      console.error(
        `UAT_ACCESS=FAIL ${error instanceof assert.AssertionError && /negative probe|administrative access|foreign buckets/.test(error.message) ? error.message : error.message.startsWith('UAT access step failed') ? error.message : 'Configuration or verification failed; inspect locally without sharing credentials.'}`
      );
      process.exitCode = 1;
    });
}

module.exports = {
  adminDeniedResult,
  cleanupObjects,
  databaseUrl,
  deniedDatabase,
  deniedStorage,
  storagePolicy,
  validateConfig
};
