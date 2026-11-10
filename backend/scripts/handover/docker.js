const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { root } = require('./config');

function docker(config, args, input) {
  const result = spawnSync('docker', args, {
    cwd: root,
    encoding: 'utf8',
    windowsHide: true,
    maxBuffer: 16 * 1024 * 1024,
    input
  });
  if (result.error || result.status !== 0) {
    const log = path.join(config.directory, `failure-${Date.now()}.log`);
    fs.writeFileSync(log, (result.stdout || '') + (result.stderr || ''), { mode: 0o600 });
    throw new Error('Docker operation failed; inspect the private failure log in ' + config.directory);
  }
  return result.stdout.trim();
}

function compose(config, args) {
  return docker(config, [
    'compose',
    '--project-directory',
    root,
    '-p',
    config.project,
    '--env-file',
    config.envFile,
    '-f',
    path.join(root, 'docker-compose.handover.yml'),
    '--profile',
    'rehearsal',
    ...args
  ]);
}

function service(config, name, running = true) {
  const id = compose(config, ['ps', ...(running ? [] : ['--all']), '-q', name]);
  if (!/^[a-f0-9]{64}$/.test(id)) throw new Error('Expected exactly one rehearsal service: ' + name);
  const item = JSON.parse(docker(config, ['inspect', id]))[0];
  if (
    item.Config.Labels['com.docker.compose.project'] !== config.project ||
    item.Config.Labels['com.docker.compose.service'] !== name
  )
    throw new Error('Container ownership mismatch');
  return item;
}

function sql(config, statement) {
  return docker(config, [
    'exec',
    service(config, 'postgres').Id,
    'psql',
    '--no-psqlrc',
    '-U',
    'marketplace_admin',
    '-d',
    'marketplace',
    '-Atc',
    statement
  ]);
}

function up(config) {
  const images = {};
  for (const key of [
    'BACKEND_IMAGE',
    'MIGRATE_IMAGE',
    'FRONTEND_IMAGE',
    'POSTGRES_IMAGE',
    'ANTIVIRUS_IMAGE'
  ]) {
    const item = JSON.parse(docker(config, ['image', 'inspect', config.variables[key]]))[0];
    images[key] = { reference: config.variables[key], id: item.Id };
  }
  compose(config, ['up', '-d', '--wait', '--wait-timeout', '480', 'frontend', 'mailpit']);
  const report = {
    images,
    migrations: Number(
      sql(
        config,
        'SELECT count(*) FROM _prisma_migrations WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL'
      )
    )
  };
  const expected = fs
    .readdirSync(path.join(root, 'backend/prisma/migrations'), { withFileTypes: true })
    .filter((item) => item.isDirectory() && /^\d/.test(item.name)).length;
  if (report.migrations !== expected)
    throw new Error(`Rehearsal did not apply the expected ${expected} migrations`);
  fs.writeFileSync(path.join(config.directory, 'images.json'), JSON.stringify(report, null, 2));
  return report;
}

module.exports = { docker, compose, service, sql, up };
