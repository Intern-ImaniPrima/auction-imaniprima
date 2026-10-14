const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { createHash, randomBytes, randomUUID } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const {
  DeleteObjectCommand,
  GetObjectCommand,
  ListBucketsCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client
} = require('@aws-sdk/client-s3');

const image = 'minio/minio:RELEASE.2025-09-07T16-13-09Z';
const archiveHelper =
  'postgres:16.15-alpine@sha256:721873c34ceb9f8d8fc265984940dc982404c105f19ad51be9fdc5970a6080ea';
const label = 'auction.backup-restore-drill';
const uatProject = 'auction_imaniprima_uat';
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function docker(args, options = {}) {
  const result = spawnSync('docker', args, {
    encoding: 'utf8',
    timeout: 120000,
    maxBuffer: 16 * 1024 * 1024,
    ...options
  });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`Restore Docker command failed (exit ${result.status}).`);
  return result.stdout.trim();
}

function client(endpoint, accessKeyId, secretAccessKey) {
  return new S3Client({
    endpoint,
    region: 'us-east-1',
    forcePathStyle: true,
    credentials: { accessKeyId, secretAccessKey },
    requestHandler: { connectionTimeout: 5000, requestTimeout: 15000 },
    maxAttempts: 2
  });
}

async function digest(stream) {
  const hash = createHash('sha256');
  let bytes = 0;
  for await (const chunk of stream) {
    hash.update(chunk);
    bytes += chunk.length;
  }
  return { sha256: hash.digest('hex'), bytes };
}

async function inventory(storage) {
  const buckets = (await storage.send(new ListBucketsCommand({}))).Buckets || [];
  const objects = [];
  for (const bucket of buckets) {
    let token;
    do {
      const result = await storage.send(
        new ListObjectsV2Command({ Bucket: bucket.Name, ContinuationToken: token })
      );
      for (const object of result.Contents || []) {
        const response = await storage.send(new GetObjectCommand({ Bucket: bucket.Name, Key: object.Key }));
        const content = await digest(response.Body);
        assert.equal(content.bytes, object.Size);
        objects.push({
          bucket: bucket.Name,
          key: object.Key,
          ...content,
          contentType: response.ContentType || null,
          contentDisposition: response.ContentDisposition || null,
          contentEncoding: response.ContentEncoding || null,
          cacheControl: response.CacheControl || null,
          metadata: Object.fromEntries(
            Object.entries(response.Metadata || {}).sort(([a], [b]) => a.localeCompare(b))
          )
        });
      }
      token = result.IsTruncated ? result.NextContinuationToken : undefined;
      if (result.IsTruncated && !token) throw new Error('Incomplete object listing.');
    } while (token);
  }
  return {
    buckets: buckets.map((bucket) => bucket.Name).sort(),
    objects: objects.sort((a, b) => `${a.bucket}/${a.key}`.localeCompare(`${b.bucket}/${b.key}`))
  };
}

async function ready(container) {
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const result = spawnSync(
      'docker',
      ['exec', container, 'curl', '-fsS', '--max-time', '2', 'http://127.0.0.1:9000/minio/health/ready'],
      { encoding: 'utf8', timeout: 5000 }
    );
    if (result.status === 0) return;
    await delay(1000);
  }
  throw new Error('Restored MinIO did not become ready.');
}

function sameInventory(actual, expected) {
  // Do not include object keys or document metadata in terminal assertion output.
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error('Object inventory mismatch; inspect the confidential backup inventory locally.');
  }
}

function assertService(inspected, project, service) {
  assert.equal(inspected.Config.Labels['com.docker.compose.project'], project);
  assert.equal(inspected.Config.Labels['com.docker.compose.service'], service);
  assert.ok(inspected.State.Running, 'Source service must be running.');
}

function service(project, name) {
  const ids = docker([
    'ps',
    '-q',
    '--filter',
    `label=com.docker.compose.project=${project}`,
    '--filter',
    `label=com.docker.compose.service=${name}`
  ])
    .split(/\s+/)
    .filter(Boolean);
  assert.equal(ids.length, 1, 'Exactly one running source service is required.');
  const inspected = JSON.parse(docker(['inspect', ids[0]]))[0];
  assertService(inspected, project, name);
  return inspected;
}

function sourceClient(source) {
  const bindings = source.NetworkSettings.Ports['9000/tcp'] || [];
  const binding = bindings.find((entry) => entry.HostIp === '127.0.0.1');
  assert.ok(binding, 'Source MinIO must have a loopback port binding.');
  const environment = Object.fromEntries(
    source.Config.Env.map((entry) => {
      const index = entry.indexOf('=');
      return [entry.slice(0, index), entry.slice(index + 1)];
    })
  );
  assert.ok(
    environment.MINIO_ROOT_USER && environment.MINIO_ROOT_PASSWORD,
    'Source credentials are missing.'
  );
  return client(
    `http://127.0.0.1:${binding.HostPort}`,
    environment.MINIO_ROOT_USER,
    environment.MINIO_ROOT_PASSWORD
  );
}

function validateArchive(manifest) {
  assert.ok(
    ['auction_imaniprima', uatProject].includes(manifest.sourceProject),
    'Unsupported source project.'
  );
  const matches = (manifest.files || []).filter((file) => file.name === 'minio-data.tar.gz');
  assert.equal(matches.length, 1, 'Exactly one MinIO archive must be present.');
  const archive = matches[0];
  assert.ok(/^[a-f0-9]{64}$/.test(archive.sha256), 'Invalid archive checksum.');
  assert.ok(Number.isSafeInteger(archive.sizeBytes) && archive.sizeBytes > 0, 'Invalid archive size.');
  if (manifest.sourceProject === uatProject) {
    assert.ok(
      manifest.minioInventory && Array.isArray(manifest.minioInventory.objects),
      'UAT backup inventory is required.'
    );
  }
  return archive;
}

function backupDirectory(root) {
  const repository = fs.realpathSync(path.resolve(__dirname, '../..'));
  function outsideRepository(directory) {
    const relative = path.relative(repository, directory);
    assert.ok(
      relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative),
      'Confidential backups must be outside the repository.'
    );
  }
  outsideRepository(path.resolve(root));
  fs.mkdirSync(root, { recursive: true });
  const resolvedRoot = fs.realpathSync(root);
  outsideRepository(resolvedRoot);
  assert.ok(!resolvedRoot.includes(','), 'Backup root cannot contain a comma.');
  const directory = path.join(
    resolvedRoot,
    `minio-${new Date().toISOString().replace(/[:.]/g, '-')}-${randomUUID()}`
  );
  assert.equal(path.dirname(directory), resolvedRoot, 'Backup must remain within its destination.');
  fs.mkdirSync(directory);
  return directory;
}

function cleanupOwned(resources, id, execute = docker) {
  assert.ok(/^[a-f0-9-]{36}$/.test(id), 'Invalid drill identifier.');
  const name = `auction-restore-minio-${id}`;
  const failures = [];
  for (const resource of ['container', 'volume', 'network']) {
    if (!resources[resource]) continue;
    try {
      const inspect = resource === 'container' ? ['inspect', name] : [resource, 'inspect', name];
      const own = JSON.parse(execute(inspect))[0];
      assert.equal((resource === 'container' ? own.Config.Labels : own.Labels)[label], id);
      if (resource === 'container') execute(['stop', '--timeout', '10', name]);
      else {
        if (resource === 'network') assert.equal(own.Internal, true);
        execute([resource, 'rm', name]);
      }
    } catch (_error) {
      failures.push(resource);
    }
  }
  if (failures.length)
    throw new Error(
      `Drill cleanup incomplete (${failures.join(', ')}); inspect ownership labels before removing resources.`
    );
}

async function restartSources(stopped, minioId, execute = docker, waitForReady = ready) {
  const failures = [];
  for (const item of [...stopped].reverse()) {
    try {
      const inspected = JSON.parse(execute(['inspect', item.Id]))[0];
      assert.equal(inspected.Config.Labels['com.docker.compose.project'], uatProject);
      execute(['start', item.Id]);
      if (item.Id === minioId) await waitForReady(item.Id);
    } catch (_error) {
      failures.push(item.Config.Labels['com.docker.compose.service']);
    }
  }
  if (failures.length) throw new Error(`UAT service restart failed: ${failures.join(', ')}.`);
}

async function captureUatBackup(root) {
  const source = service(uatProject, 'minio');
  const backend = service(uatProject, 'backend');
  docker(['image', 'inspect', archiveHelper]);
  assert.equal(source.Config.Image, image, 'Unsupported source MinIO image.');
  const mount = source.Mounts.filter((entry) => entry.Destination === '/data');
  assert.equal(mount.length, 1, 'Exactly one source data mount is required.');
  assert.equal(mount[0].Type, 'volume', 'Source MinIO must use a named volume.');
  const sourceVolume = JSON.parse(docker(['volume', 'inspect', mount[0].Name]))[0];
  assert.equal(sourceVolume.Labels['com.docker.compose.project'], uatProject);
  assert.equal(sourceVolume.Labels['com.docker.compose.volume'], 'minio_data');
  const backup = backupDirectory(root);
  const original = sourceClient(source);
  const stopped = [];
  try {
    // Stop the application writer before capturing the baseline. Never write to the source S3 API.
    stopped.push(backend);
    docker(['stop', '--timeout', '20', backend.Id]);
    const baseline = await inventory(original);
    assert.ok(baseline.objects.length > 0, 'Backup requires at least one source object.');
    stopped.push(source);
    docker(['stop', '--timeout', '20', source.Id]);
    docker([
      'run',
      '--rm',
      '--pull=never',
      '--network',
      'none',
      '--mount',
      `type=volume,source=${sourceVolume.Name},target=/source,readonly`,
      '--mount',
      `type=bind,source=${backup},target=/backup`,
      '--entrypoint',
      'tar',
      archiveHelper,
      '-czf',
      '/backup/minio-data.tar.gz',
      '-C',
      '/source',
      '.'
    ]);
    const archiveHash = await digest(fs.createReadStream(path.join(backup, 'minio-data.tar.gz')));
    const manifest = {
      createdAt: new Date().toISOString(),
      sourceProject: uatProject,
      sourceImageId: source.Image,
      scope: 'UAT MinIO storage only; database, Mailpit and local uploads use separate backups',
      minioConsistency: 'application writer and MinIO stopped while archiving',
      minioInventory: baseline,
      files: [{ name: 'minio-data.tar.gz', sizeBytes: archiveHash.bytes, sha256: archiveHash.sha256 }]
    };
    fs.writeFileSync(path.join(backup, 'manifest.json'), JSON.stringify(manifest, null, 2), { mode: 0o600 });
    console.log(`BACKUP_PATH=${backup}`);
    return backup;
  } finally {
    original.destroy();
    await restartSources(stopped, source.Id);
  }
}

async function restoreWorker(action) {
  const { DRILL_ENDPOINT: endpoint, DRILL_ID: id, DRILL_BUCKET: bucket } = process.env;
  assert.ok(
    /^http:\/\/auction-restore-minio-[a-f0-9-]{36}:9000$/.test(endpoint || ''),
    'Invalid drill endpoint.'
  );
  assert.ok(/^[a-f0-9-]{36}$/.test(id || ''), 'Invalid drill identifier.');
  const storage = client(endpoint, process.env.MINIO_ROOT_USER, process.env.MINIO_ROOT_PASSWORD);
  const key = `restore-drill/${id}.txt`;
  const body = Buffer.from('Isolated MinIO restore drill; not a production object.');
  try {
    if (action === 'inventory') return await inventory(storage);
    assert.ok(bucket, 'Drill bucket is required.');
    if (action === 'write') {
      await storage.send(
        new PutObjectCommand({
          Bucket: bucket,
          Key: key,
          Body: body,
          ContentType: 'text/plain',
          Metadata: { purpose: 'isolated-restore' }
        })
      );
    }
    if (action === 'write' || action === 'read') {
      const response = await storage.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
      assert.deepEqual(await digest(response.Body), await digest([body]));
      assert.equal(response.ContentType, 'text/plain');
      assert.equal(response.Metadata.purpose, 'isolated-restore');
      return { status: 'PASS' };
    }
    if (action === 'delete') {
      await storage.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
      return await inventory(storage);
    }
    throw new Error('Unsupported drill action.');
  } finally {
    storage.destroy();
  }
}

async function main() {
  const capture = process.argv[2] === '--backup-uat';
  const backup = capture
    ? await captureUatBackup(process.argv[3] || 'D:\\Backups\\auction_imaniprima_uat')
    : fs.realpathSync(process.argv[2] || '');
  if (backup.includes(',')) throw new Error('Backup path cannot contain a comma.');
  const manifestPath = path.join(backup, 'manifest.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8').replace(/^\uFEFF/, ''));
  const archive = validateArchive(manifest);
  const archiveHash = await digest(fs.createReadStream(path.join(backup, archive.name)));
  assert.equal(archiveHash.sha256, archive.sha256);
  assert.equal(archiveHash.bytes, archive.sizeBytes);

  const source = service(manifest.sourceProject, 'minio');
  assert.equal(source.Config.Image, image, 'Restore must use the same supported MinIO image.');
  assert.ok(source.State.Running);
  if (manifest.sourceImageId)
    assert.equal(source.Image, manifest.sourceImageId, 'Restore image changed since backup.');
  docker(['image', 'inspect', archiveHelper]);
  const workerImage = JSON.parse(docker(['image', 'inspect', 'auction_imaniprima-backend:latest']))[0].Id;
  const original = sourceClient(source);
  const id = randomUUID();
  const volume = `auction-restore-minio-${id}`;
  const container = `auction-restore-minio-${id}`;
  const network = `auction-restore-minio-${id}`;
  let createdVolume = false;
  let createdContainer = false;
  let createdNetwork = false;
  let result;
  try {
    const baseline = manifest.minioInventory || (await inventory(original));
    assert.ok(baseline.objects.length > 0, 'Restore drill requires at least one source object.');
    docker(['volume', 'create', '--label', `${label}=${id}`, volume]);
    createdVolume = true;
    docker([
      'run',
      '--rm',
      '--pull=never',
      '--network',
      'none',
      '--mount',
      `type=bind,source=${backup},target=/backup,readonly`,
      '--mount',
      `type=volume,source=${volume},target=/restore`,
      '--entrypoint',
      'tar',
      archiveHelper,
      '-xzf',
      '/backup/minio-data.tar.gz',
      '-C',
      '/restore'
    ]);
    docker(['network', 'create', '--internal', '--label', `${label}=${id}`, network]);
    createdNetwork = true;
    const credentials = {
      MINIO_ROOT_USER: `restore${randomBytes(6).toString('hex')}`,
      MINIO_ROOT_PASSWORD: randomBytes(32).toString('hex')
    };
    docker(
      [
        'run',
        '-d',
        '--rm',
        '--pull=never',
        '--name',
        container,
        '--label',
        `${label}=${id}`,
        '--network',
        network,
        '--security-opt',
        'no-new-privileges:true',
        '--mount',
        `type=volume,source=${volume},target=/data`,
        '-e',
        'MINIO_ROOT_USER',
        '-e',
        'MINIO_ROOT_PASSWORD',
        source.Image,
        'server',
        '/data'
      ],
      { env: { ...process.env, ...credentials } }
    );
    createdContainer = true;
    await ready(container);
    function runWorker(action, bucket = '') {
      return JSON.parse(
        docker(
          [
            'run',
            '--rm',
            '--pull=never',
            '--network',
            network,
            '--read-only',
            '--cap-drop',
            'ALL',
            '--security-opt',
            'no-new-privileges:true',
            '--mount',
            `type=bind,source=${__filename},target=/app/restore-drill.js,readonly`,
            '-e',
            'MINIO_ROOT_USER',
            '-e',
            'MINIO_ROOT_PASSWORD',
            '-e',
            'DRILL_ENDPOINT',
            '-e',
            'DRILL_ID',
            '-e',
            'DRILL_BUCKET',
            '--entrypoint',
            'node',
            workerImage,
            '/app/restore-drill.js',
            '--restore-worker',
            action
          ],
          {
            env: {
              ...process.env,
              ...credentials,
              DRILL_ENDPOINT: `http://${container}:9000`,
              DRILL_ID: id,
              DRILL_BUCKET: bucket
            }
          }
        )
      );
    }
    const inspected = JSON.parse(docker(['inspect', container]))[0];
    assert.equal(inspected.Config.Labels[label], id);
    assert.ok(
      !Object.values(inspected.NetworkSettings.Ports || {}).some((bindings) => bindings?.length),
      'Drill must not publish ports.'
    );
    const recovered = runWorker('inventory');
    sameInventory(recovered, baseline);
    const bucket = recovered.buckets[0];
    assert.equal(runWorker('write', bucket).status, 'PASS');
    docker(['restart', '--timeout', '10', container]);
    await ready(container);
    assert.equal(runWorker('read', bucket).status, 'PASS');
    sameInventory(runWorker('delete', bucket), recovered);
    result = {
      checkedAt: new Date().toISOString(),
      image,
      imageId: source.Image,
      sourceProject: manifest.sourceProject,
      archiveSha256: archive.sha256,
      bucketCount: recovered.buckets.length,
      objectCount: recovered.objects.length,
      totalBytes: recovered.objects.reduce((sum, object) => sum + object.bytes, 0),
      backupInventoryMatch: true,
      contentMetadataMatch: true,
      isolatedInternalNetwork: true,
      publishedPorts: false,
      uploadDownloadRestartDelete: 'PASS',
      scope: `${manifest.sourceProject} MinIO only; current objects and content metadata verified; IAM, historical versions and local uploads not separately validated`,
      status: 'PASS'
    };
  } finally {
    original.destroy();
    cleanupOwned({ container: createdContainer, volume: createdVolume, network: createdNetwork }, id);
  }
  result.cleanupVerified = true;
  const reportDirectory = path.resolve(__dirname, '../test-results/restore-minio');
  fs.mkdirSync(reportDirectory, { recursive: true });
  const report = path.join(reportDirectory, `${id}.json`);
  fs.writeFileSync(report, JSON.stringify(result, null, 2));
  manifest.minioRestoreVerification = result;
  if (manifest.restoreVerification) {
    manifest.restoreVerification.objectStorage =
      'MinIO restored to an isolated volume; object hashes, read/write and restart persistence verified';
  }
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));
  console.log(`MINIO_RESTORE=PASS BUCKETS=${result.bucketCount} OBJECTS=${result.objectCount}`);
  console.log(`REPORT=${report}`);
}

if (require.main === module) {
  if (process.argv[2] === '--restore-worker') {
    restoreWorker(process.argv[3])
      .then((result) => console.log(JSON.stringify(result)))
      .catch(() => {
        console.error('Isolated storage worker failed.');
        process.exitCode = 1;
      });
  } else {
    main().catch((error) => {
      console.error(`MINIO_RESTORE=FAIL ${error.message}`);
      process.exitCode = 1;
    });
  }
}

module.exports = {
  assertService,
  backupDirectory,
  cleanupOwned,
  digest,
  inventory,
  restartSources,
  restoreWorker,
  sameInventory,
  validateArchive
};
