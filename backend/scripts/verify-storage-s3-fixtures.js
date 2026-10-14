const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { createHash, randomBytes, randomUUID } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { CreateBucketCommand, GetObjectCommand, PutObjectCommand, S3Client } = require('@aws-sdk/client-s3');
const { inventory, sameInventory } = require('./verify-minio-backup');
const { normalizeObjectKey } = require('../src/utils/storage/local-storage.provider');

const IMAGE = 'minio/minio:RELEASE.2025-09-07T16-13-09Z';
const LABEL = 'auction.storage-fixture';
const backendRoot = path.resolve(__dirname, '..');
const repository = path.resolve(backendRoot, '..');
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let stage = 'preflight';
function setStage(value) {
  stage = value;
  console.log(`S3_DRILL_STAGE=${value}`);
}

function docker(args, options = {}) {
  const result = spawnSync('docker', args, { encoding: 'utf8', timeout: 60_000, ...options });
  if (result.status !== 0) throw new Error(`Fixture Docker ${args[0]} operation failed; output suppressed.`);
  return result.stdout.trim();
}

function names(id) {
  assert.match(id, /^[a-f0-9-]{36}$/);
  const base = `auction-storage-fixture-${id}`;
  return { network: base, source: `${base}-source`, restore: `${base}-restore` };
}

function assertDatabase(value, id) {
  const url = new URL(value);
  assert.ok(['postgres:', 'postgresql:'].includes(url.protocol));
  assert.ok(['127.0.0.1', 'localhost'].includes(url.hostname));
  assert.equal(url.port, '5435');
  assert.equal(url.pathname, `/auction_storage_e2e_${id.replaceAll('-', '')}`);
  assert.equal(url.searchParams.toString(), 'schema=e2e_storage_s3');
  return value;
}

function assertContainer(item, id, role) {
  const owned = names(id);
  assert.ok(['source', 'restore'].includes(role));
  assert.equal(item.Name, `/${owned[role]}`, 'Fixture container name mismatch.');
  assert.equal(item.Config.Labels[LABEL], id, 'Fixture container ownership mismatch.');
  assert.equal(item.HostConfig.NetworkMode, owned.network, 'Fixture network mismatch.');
  assert.ok(item.State.Running, 'Fixture container is not running.');
  const bindings = item.NetworkSettings.Ports['9000/tcp'];
  assert.equal(bindings?.length, 1, 'Fixture requires one published API port.');
  assert.equal(bindings[0].HostIp, '127.0.0.1', 'Fixture API must bind loopback only.');
  assert.match(bindings[0].HostPort, /^\d+$/);
  assert.ok(Number(bindings[0].HostPort) > 1024);
  for (const [port, addresses] of Object.entries(item.NetworkSettings.Ports)) {
    if (port !== '9000/tcp') assert.ok(!addresses?.length);
  }
  assert.equal(item.Mounts.find((mount) => mount.Destination === '/data')?.Name, `${owned[role]}-data`);
  return `http://127.0.0.1:${bindings[0].HostPort}`;
}

function checkedEndpoint(id, role) {
  const owned = names(id);
  const item = JSON.parse(docker(['inspect', owned[role]]))[0];
  const volume = JSON.parse(docker(['volume', 'inspect', `${owned[role]}-data`]))[0];
  const network = JSON.parse(docker(['network', 'inspect', owned.network]))[0];
  assert.equal(volume.Labels[LABEL], id);
  assert.equal(network.Labels[LABEL], id);
  assert.equal(network.Driver, 'bridge');
  assert.equal(network.Internal, false);
  return assertContainer(item, id, role);
}

function validateManifest(manifest) {
  assert.equal(manifest.version, 1);
  assert.ok(Array.isArray(manifest.objects) && manifest.objects.length > 0 && manifest.objects.length <= 20);
  const keys = new Set();
  const files = new Set();
  for (const object of manifest.objects) {
    assert.ok(typeof object.key === 'string' && object.key.startsWith('verifications/'));
    assert.equal(object.key, normalizeObjectKey(object.key));
    assert.ok(!keys.has(object.key) && !files.has(object.file));
    assert.match(object.file, /^[a-f0-9]{64}\.bin$/);
    assert.match(object.sha256, /^[a-f0-9]{64}$/);
    assert.ok(Number.isSafeInteger(object.bytes) && object.bytes > 0 && object.bytes <= 1024 * 1024);
    keys.add(object.key);
    files.add(object.file);
  }
  return manifest;
}

function assertBytes(bytes, expected) {
  assert.equal(bytes.length, expected.bytes, 'Fixture backup length mismatch.');
  assert.equal(
    createHash('sha256').update(bytes).digest('hex'),
    expected.sha256,
    'Fixture backup SHA256 mismatch.'
  );
}

async function backupObjects(client, snapshot, directory) {
  fs.mkdirSync(directory);
  const objects = [];
  for (const object of snapshot.objects) {
    const response = await client.send(new GetObjectCommand({ Bucket: object.bucket, Key: object.key }));
    const bytes = Buffer.from(await response.Body.transformToByteArray());
    assertBytes(bytes, object);
    const file = `${createHash('sha256').update(object.key).digest('hex')}.bin`;
    fs.writeFileSync(path.join(directory, file), bytes, { flag: 'wx' });
    objects.push({ ...object, file });
  }
  fs.writeFileSync(path.join(directory, 'manifest.json'), JSON.stringify({ version: 1, objects }, null, 2), {
    flag: 'wx'
  });
}

async function restoreObjects(client, bucket, directory) {
  const manifest = validateManifest(
    JSON.parse(fs.readFileSync(path.join(directory, 'manifest.json'), 'utf8'))
  );
  // Check every file before the first write to the fresh restore bucket.
  const files = manifest.objects.map((object) => {
    const bytes = fs.readFileSync(path.join(directory, object.file));
    assertBytes(bytes, object);
    return { object, bytes };
  });
  for (const { object, bytes } of files) {
    await client.send(
      new PutObjectCommand({
        Bucket: bucket,
        Key: object.key,
        Body: bytes,
        ...(object.contentType ? { ContentType: object.contentType } : {}),
        ...(object.cacheControl ? { CacheControl: object.cacheControl } : {}),
        ...(object.contentDisposition ? { ContentDisposition: object.contentDisposition } : {}),
        ...(object.contentEncoding ? { ContentEncoding: object.contentEncoding } : {}),
        Metadata: object.metadata
      })
    );
  }
}

function client(endpoint, prefix) {
  return new S3Client({
    endpoint,
    region: 'us-east-1',
    forcePathStyle: true,
    credentials: {
      accessKeyId: process.env[`${prefix}_USER`],
      secretAccessKey: process.env[`${prefix}_PASSWORD`]
    },
    requestHandler: { connectionTimeout: 5000, requestTimeout: 15000 },
    maxAttempts: 1
  });
}

async function worker() {
  const id = process.env.DRILL_ID;
  names(id);
  assertDatabase(process.env.DATABASE_URL, id);
  const directory = path.join(backendRoot, 'test-results/storage-s3-fixture', id);
  fs.mkdirSync(directory, { recursive: true });
  const source = client(checkedEndpoint(id, 'source'), 'DRILL_SOURCE');
  const restore = client(checkedEndpoint(id, 'restore'), 'DRILL_RESTORE');
  const bucket = `fixture-${id}`;
  const prisma = require('../src/config/prisma');
  const { createObjectStorage } = require('../src/utils/storage/object-storage');
  const {
    executeVerificationDocumentCleanup
  } = require('../src/modules/verifications/verification-document-cleanup.service');
  const idempotency = require('../src/modules/idempotency/idempotency.service');
  const { IDEMPOTENCY_OPERATIONS } = require('../src/constants/idempotency');
  const storage = createObjectStorage(
    { storageProvider: 's3', s3Bucket: bucket, s3Region: 'us-east-1' },
    {
      s3: { client: source, signingClient: source }
    }
  );
  try {
    setStage('fixture-upload');
    await source.send(new CreateBucketCommand({ Bucket: bucket }));
    await restore.send(new CreateBucketCommand({ Bucket: bucket }));
    const body = Buffer.from('%PDF-1.4\nSynthetic storage drill, not a customer document.\n');
    const options = {
      contentType: 'application/pdf',
      cacheControl: 'private, no-store',
      metadata: { purpose: 'isolated-fixture' }
    };
    const referenced = await storage.putObject('verifications/referenced.pdf', body, options);
    const orphan = await storage.putObject('verifications/old-orphan.pdf', body, options);
    const older = (await storage.listObjects('verifications')).find((object) => object.key === orphan.key);
    const cutoff = new Date(older.modifiedAt.getTime() + 1);
    await sleep(1100);
    const recent = await storage.putObject('verifications/recent-orphan.pdf', body, options);
    const recentObject = (await storage.listObjects('verifications')).find(
      (object) => object.key === recent.key
    );
    assert.ok(recentObject.modifiedAt > cutoff);
    const user = await prisma.user.create({
      data: {
        name: 'Storage Fixture Operator',
        email: `storage-fixture-${id}@imaniprima.local`,
        passwordHash: await require('bcrypt').hash(randomBytes(32).toString('hex'), 10)
      }
    });
    await prisma.verificationRequest.create({
      data: {
        userId: user.id,
        documentType: 'COMPANY_LEGAL_DOCUMENT',
        documentUrl: referenced.storageUrl
      }
    });
    let logicalNow = new Date(cutoff.getTime() + 24 * 60 * 60 * 1000);
    const runOptions = () => ({
      actorId: user.id,
      trigger: 'ADMIN',
      now: logicalNow,
      clock: () => logicalNow,
      minAgeHours: 24,
      batchSize: 1,
      storage
    });
    const preview = await executeVerificationDocumentCleanup({ ...runOptions(), mode: 'DRY_RUN' });
    assert.equal(preview.result.planned, 1);
    assert.equal(preview.result.deleted, 0);
    assert.ok(await storage.statObject(orphan.storageUrl));
    const payload = { namespace: 'VERIFICATIONS', minimumAgeHours: 24, batchSize: 1 };
    const key = randomUUID();
    async function cleanup() {
      const claim = await idempotency.claim({
        userId: user.id,
        operation: IDEMPOTENCY_OPERATIONS.STORAGE_CLEANUP,
        key,
        payload
      });
      if (claim.replayed) return claim;
      const data = await executeVerificationDocumentCleanup({ ...runOptions(), mode: 'DELETE' });
      await idempotency.complete(claim.recordId, data);
      return { data, replayed: false };
    }
    setStage('real-cleanup');
    const deleted = await cleanup();
    assert.equal(deleted.data.result.deleted, 1);
    assert.equal(await storage.statObject(orphan.storageUrl), null);
    assert.deepEqual(await storage.readObject(referenced.storageUrl), body);
    assert.deepEqual(await storage.readObject(recent.storageUrl), body);
    const trap = await storage.putObject('verifications/replay-trap.pdf', body, options);
    const trapObject = (await storage.listObjects('verifications')).find((object) => object.key === trap.key);
    logicalNow = new Date(trapObject.modifiedAt.getTime() + 1 + 24 * 60 * 60 * 1000);
    const replay = await cleanup();
    assert.equal(replay.replayed, true);
    assert.equal(replay.data.id, deleted.data.id);
    assert.ok(await storage.statObject(trap.storageUrl));
    assert.ok(await storage.statObject(recent.storageUrl));
    assert.equal(await prisma.storageCleanupRun.count({ where: { mode: 'DELETE' } }), 1);
    setStage('backup-restore');
    const snapshot = await inventory(source);
    assert.equal(snapshot.objects.length, 3);
    const backup = path.join(directory, 'backup');
    setStage('backup-export');
    await backupObjects(source, snapshot, backup);
    setStage('restore-write');
    await restoreObjects(restore, bucket, backup);
    setStage('restore-compare');
    const restored = await inventory(restore);
    fs.writeFileSync(
      path.join(directory, 'comparison.json'),
      JSON.stringify({ expected: snapshot, restored }, null, 2)
    );
    sameInventory(restored, snapshot);
    setStage('restore-restart');
    docker(['restart', '--timeout', '10', names(id).restore]);
    await ready(checkedEndpoint(id, 'restore'));
    setStage('restore-after-restart');
    const restarted = client(checkedEndpoint(id, 'restore'), 'DRILL_RESTORE');
    try {
      sameInventory(await inventory(restarted), snapshot);
    } finally {
      restarted.destroy();
    }
    assert.deepEqual(await storage.readObject(referenced.storageUrl), body);
    assert.equal(await prisma.verificationRequest.count(), 1);
    const result = {
      status: 'PASS',
      provider: 'MinIO/S3',
      cleanupDeleted: 1,
      referencedPreserved: true,
      recentPreserved: true,
      replayPreservedAdditionalObject: true,
      deleteRunCount: 1,
      backupObjects: 3,
      sha256AndMetadataMatch: true,
      restoreSurvivesRestart: true,
      logicalCutoffOnly: true,
      apiBrowserTest: false,
      scope: 'Synthetic fixtures only; object-level backup, not volume/IAM/version restore'
    };
    fs.writeFileSync(path.join(directory, 'result.json'), JSON.stringify(result, null, 2));
    console.log('S3_CLEANUP=PASS BACKUP_RESTORE=PASS OBJECTS=3');
  } finally {
    await prisma.$disconnect();
    source.destroy();
    restore.destroy();
  }
}

async function ready(endpoint) {
  for (let attempt = 0; attempt < 40; attempt += 1) {
    try {
      const response = await fetch(`${endpoint}/minio/health/ready`, { signal: AbortSignal.timeout(2000) });
      if (response.ok) return;
    } catch {
      /* The disposable server is still starting. */
    }
    await sleep(500);
  }
  throw new Error('Disposable MinIO did not become ready.');
}

function removeOwned(resources, id) {
  const failures = [];
  for (const [kind, name] of resources.reverse()) {
    try {
      const command = kind === 'container' ? ['inspect', name] : [kind, 'inspect', name];
      const inspected = JSON.parse(docker(command))[0];
      assert.equal((kind === 'container' ? inspected.Config.Labels : inspected.Labels)[LABEL], id);
      if (kind === 'network') assert.equal(inspected.Driver, 'bridge');
      docker(kind === 'container' ? ['rm', '-f', name] : [kind, 'rm', name]);
    } catch {
      failures.push(kind);
    }
  }
  if (failures.length) throw new Error('Fixture resource cleanup incomplete; inspect ownership labels.');
}

async function main() {
  setStage('preflight');
  const c = require('dotenv').parse(fs.readFileSync(path.join(repository, '.env.uat')));
  assert.equal(c.COMPOSE_PROJECT_NAME, 'auction_imaniprima_uat');
  assert.equal(c.POSTGRES_PORT, '5435');
  assert.ok(c.POSTGRES_PASSWORD);
  const id = randomUUID();
  const owned = names(id);
  const database = `auction_storage_e2e_${id.replaceAll('-', '')}`;
  const compose = [
    'compose',
    '-p',
    'auction_imaniprima_uat',
    '--env-file',
    '.env.uat',
    '-f',
    'docker-compose.yml',
    '-f',
    'docker-compose.uat.yml'
  ];
  const pgId = docker([...compose, 'ps', '-q', 'postgres'], { cwd: repository });
  const pg = JSON.parse(docker(['inspect', pgId]))[0];
  assert.equal(pg.Config.Labels['com.docker.compose.project'], 'auction_imaniprima_uat');
  assert.equal(pg.Config.Labels['com.docker.compose.service'], 'postgres');
  docker(['image', 'inspect', IMAGE]);
  const resources = [];
  let createdDatabase = false;
  try {
    docker([...compose, 'exec', '-T', 'postgres', 'createdb', '-U', 'auction_uat', database], {
      cwd: repository
    });
    createdDatabase = true;
    docker([
      'network',
      'create',
      '--driver',
      'bridge',
      '--opt',
      'com.docker.network.bridge.host_binding_ipv4=127.0.0.1',
      '--label',
      `${LABEL}=${id}`,
      owned.network
    ]);
    resources.push(['network', owned.network]);
    const credentials = {};
    for (const role of ['source', 'restore']) {
      setStage(`start-${role}`);
      const volume = `${owned[role]}-data`;
      docker(['volume', 'create', '--label', `${LABEL}=${id}`, volume]);
      resources.push(['volume', volume]);
      const secret = {
        MINIO_ROOT_USER: `fixture${randomBytes(8).toString('hex')}`,
        MINIO_ROOT_PASSWORD: randomBytes(32).toString('hex')
      };
      docker(
        [
          'run',
          '-d',
          '--pull=never',
          '--name',
          owned[role],
          '--label',
          `${LABEL}=${id}`,
          '--network',
          owned.network,
          '--security-opt',
          'no-new-privileges:true',
          '--publish',
          '127.0.0.1::9000',
          '--mount',
          `type=volume,source=${volume},target=/data`,
          '-e',
          'MINIO_ROOT_USER',
          '-e',
          'MINIO_ROOT_PASSWORD',
          IMAGE,
          'server',
          '/data'
        ],
        { env: { ...process.env, ...secret } }
      );
      resources.push(['container', owned[role]]);
      credentials[`DRILL_${role.toUpperCase()}_USER`] = secret.MINIO_ROOT_USER;
      credentials[`DRILL_${role.toUpperCase()}_PASSWORD`] = secret.MINIO_ROOT_PASSWORD;
      await ready(checkedEndpoint(id, role));
    }
    const env = {
      ...process.env,
      ...credentials,
      NODE_ENV: 'test',
      DRILL_ID: id,
      DATABASE_URL: `postgresql://auction_uat:${encodeURIComponent(c.POSTGRES_PASSWORD)}@127.0.0.1:5435/${database}?schema=e2e_storage_s3`
    };
    setStage('migrate-disposable-database');
    const migrate = spawnSync(
      process.execPath,
      [path.join(backendRoot, 'node_modules/prisma/build/index.js'), 'migrate', 'deploy'],
      { cwd: backendRoot, env, encoding: 'utf8', timeout: 120_000 }
    );
    if (migrate.status !== 0) throw new Error('Fixture schema migration failed; output suppressed.');
    setStage('worker');
    const result = spawnSync(process.execPath, [__filename, '--worker'], {
      cwd: backendRoot,
      env,
      stdio: 'inherit',
      timeout: 120_000
    });
    if (result.status !== 0) throw new Error('Fixture worker failed.');
    console.log(`REPORT=${path.join(backendRoot, 'test-results/storage-s3-fixture', id, 'result.json')}`);
  } finally {
    try {
      removeOwned(resources, id);
    } finally {
      if (createdDatabase)
        docker([...compose, 'exec', '-T', 'postgres', 'dropdb', '--force', '-U', 'auction_uat', database], {
          cwd: repository
        });
    }
    console.log('OWNED_STORAGE_RESOURCES_REMOVED');
  }
}

if (require.main === module) {
  (process.argv[2] === '--worker' ? worker() : main()).catch((error) => {
    console.error(`S3_FIXTURE_DRILL=FAIL STAGE=${stage}; no credentials are included in terminal output.`);
    if (error.name === 'AssertionError' || error.message.startsWith('Fixture '))
      console.error(error.message.split('\n')[0]);
    else
      console.error(
        `ERROR_TYPE=${error.name}${error.code && /^[A-Z0-9_]+$/.test(error.code) ? ` CODE=${error.code}` : ''}`
      );
    process.exitCode = 1;
  });
}

module.exports = { assertBytes, assertContainer, assertDatabase, names, removeOwned, validateManifest };
