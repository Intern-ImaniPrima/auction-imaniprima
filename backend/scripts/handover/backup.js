const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { root, hash, contained, prepare } = require('./config');
const { docker, compose, service, sql, up } = require('./docker');

function volume(config, target, name) {
  const item = service(config, target, false);
  const mount = item.Mounts.find((item) => item.Type === 'volume' && item.Destination === name);
  if (!mount || !mount.Name.startsWith(config.project + '_')) throw new Error('Unexpected rehearsal volume');
  return mount.Name;
}

function volumeFiles(config, name) {
  return JSON.parse(
    docker(config, [
      'run',
      '--rm',
      '--network',
      'none',
      '--read-only',
      '--cap-drop',
      'ALL',
      '--mount',
      `type=volume,source=${name},target=/data,readonly`,
      '--mount',
      `type=bind,source=${path.join(root, 'backend/scripts/handover/volume-manifest.js')},target=/verify.js,readonly`,
      config.variables.BACKEND_IMAGE,
      'node',
      '/verify.js',
      '/data'
    ])
  );
}

function snapshot(config) {
  const names = JSON.parse(
    sql(
      config,
      "SELECT coalesce(json_agg(tablename ORDER BY tablename), '[]') FROM pg_tables WHERE schemaname='public'"
    )
  );
  const tables = {};
  for (const name of names) {
    if (!/^[a-z_]+$/.test(name)) throw new Error('Unexpected table name in rehearsal');
    tables[name] = JSON.parse(
      sql(
        config,
        `SELECT json_build_object('rows',count(*),'digest',md5(coalesce(string_agg(to_jsonb(t)::text,E'\\n' ORDER BY to_jsonb(t)::text),''))) FROM "${name}" t`
      )
    );
  }
  return tables;
}

function archive(config, name, directory, file, restore = false) {
  docker(config, [
    'run',
    '--rm',
    '--user',
    '0',
    '--network',
    'none',
    '--mount',
    `type=volume,source=${name},target=/data${restore ? '' : ',readonly'}`,
    '--mount',
    `type=bind,source=${directory},target=/backup${restore ? ',readonly' : ''}`,
    config.variables.POSTGRES_IMAGE,
    'tar',
    restore ? '-xf' : '-cf',
    '/backup/' + file,
    '-C',
    '/data',
    ...(restore ? [] : ['.'])
  ]);
}

function backup(config) {
  const directory = contained(path.join(config.directory, 'backup-' + crypto.randomBytes(4).toString('hex')));
  fs.mkdirSync(directory);
  const uploads = volume(config, 'backend', '/app/uploads');
  const mail = volume(config, 'mailpit', '/data');
  try {
    compose(config, ['stop', '--timeout', '30', 'frontend', 'backend', 'mailpit']);
    const tables = snapshot(config);
    const files = volumeFiles(config, uploads);
    const pg = service(config, 'postgres');
    const temporary = '/tmp/' + crypto.randomUUID() + '.dump';
    docker(config, [
      'exec',
      pg.Id,
      'pg_dump',
      '-U',
      'marketplace_admin',
      '-d',
      'marketplace',
      '-Fc',
      '-f',
      temporary
    ]);
    docker(config, ['cp', pg.Id + ':' + temporary, path.join(directory, 'database.dump')]);
    docker(config, ['exec', pg.Id, 'rm', '-f', temporary]);
    archive(config, uploads, directory, 'uploads.tar');
    archive(config, mail, directory, 'mail.tar');
    fs.mkdirSync(path.join(directory, 'secrets'));
    for (const [key, filename] of Object.entries(config.files))
      fs.copyFileSync(filename, path.join(directory, 'secrets', key));
    const manifest = {
      sourceProject: config.project,
      createdAt: new Date().toISOString(),
      scope: 'Isolated local-profile rehearsal only; database, uploads, mail and cryptographic secrets',
      tables,
      secrets: Object.fromEntries(
        Object.keys(config.files).map((key) => [key, hash(path.join(directory, 'secrets', key))])
      ),
      uploads: files,
      files: Object.fromEntries(
        ['database.dump', 'uploads.tar', 'mail.tar'].map((file) => [file, hash(path.join(directory, file))])
      )
    };
    fs.writeFileSync(path.join(directory, 'manifest.json'), JSON.stringify(manifest, null, 2));
    return directory;
  } finally {
    up(config);
  }
}

function restore(source, directory) {
  directory = contained(directory);
  const manifest = JSON.parse(fs.readFileSync(path.join(directory, 'manifest.json'), 'utf8'));
  assert.equal(manifest.sourceProject, source.project);
  for (const [file, digest] of Object.entries(manifest.files)) {
    assert(['database.dump', 'uploads.tar', 'mail.tar'].includes(file));
    assert.equal(hash(path.join(directory, file)), digest, 'Backup checksum differs');
  }
  const files = Object.fromEntries(
    Object.keys(source.files).map((key) => [key, path.join(directory, 'secrets', key)])
  );
  for (const [key, filename] of Object.entries(files))
    assert.equal(hash(filename), manifest.secrets[key], 'Recovery secret checksum differs');
  const config = prepare({
    project: 'auction_handover_restore_' + crypto.randomBytes(4).toString('hex'),
    source: { files },
    port: 4417
  });
  compose(config, ['up', '-d', '--wait', '--wait-timeout', '120', 'postgres', 'mailpit']);
  compose(config, ['run', '--rm', 'access']);
  assert.equal(
    sql(config, "SELECT count(*) FROM pg_tables WHERE schemaname='public'"),
    '0',
    'Restore target must be empty'
  );
  const pg = service(config, 'postgres');
  docker(config, ['cp', path.join(directory, 'database.dump'), pg.Id + ':/tmp/rehearsal.dump']);
  docker(config, [
    'exec',
    pg.Id,
    'pg_restore',
    '--exit-on-error',
    '--clean',
    '--if-exists',
    '--no-acl',
    '-U',
    'marketplace_admin',
    '-d',
    'marketplace',
    '/tmp/rehearsal.dump'
  ]);
  assert.deepEqual(snapshot(config), manifest.tables, 'Restored database content differs');
  compose(config, ['create', 'backend']);
  archive(config, volume(config, 'backend', '/app/uploads'), directory, 'uploads.tar', true);
  assert.deepEqual(
    volumeFiles(config, volume(config, 'backend', '/app/uploads')),
    manifest.uploads,
    'Restored upload bytes differ'
  );
  compose(config, ['stop', 'mailpit']);
  archive(config, volume(config, 'mailpit', '/data'), directory, 'mail.tar', true);
  up(config);
  const result = {
    sourceProject: source.project,
    restoredProject: config.project,
    port: config.port,
    tablesCompared: Object.keys(manifest.tables).length,
    uploadFilesCompared: manifest.uploads.length,
    databaseContentVerified: true,
    uploadBytesVerified: true,
    mailRestored: true,
    completedAt: new Date().toISOString()
  };
  fs.writeFileSync(path.join(config.directory, 'restore-result.json'), JSON.stringify(result, null, 2));
  return result;
}

module.exports = { snapshot, backup, restore };
