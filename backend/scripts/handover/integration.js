const fs = require('node:fs');
const path = require('node:path');
const { root } = require('./config');
const { docker, sql, service } = require('./docker');

function integration(config) {
  if (config.project !== 'auction_handover_rehearsal')
    throw new Error('Integration requires the dedicated rehearsal');
  if (sql(config, "SELECT count(*) FROM pg_database WHERE datname='auction_ci'") === '0')
    sql(config, 'CREATE DATABASE auction_ci');
  const filename = path.join(config.directory, 'integration.secret');
  fs.writeFileSync(
    filename,
    'DATABASE_URL=postgresql://marketplace_admin:' +
      fs.readFileSync(config.files.admin, 'utf8') +
      '@127.0.0.1:5432/auction_ci?schema=public',
    { mode: 0o600 }
  );
  const mounts = [
    [path.join(root, 'backend/prisma'), '/app/prisma'],
    [path.join(root, 'backend/src'), '/app/src'],
    [path.join(root, 'backend/integration-tests'), '/app/integration-tests'],
    [path.join(root, 'backend/scripts'), '/app/scripts'],
    [path.join(root, 'quality-fixtures'), '/quality-fixtures'],
    [path.join(root, 'backend/jest.integration.config.js'), '/app/jest.integration.config.js'],
    [filename, '/run/secrets/integration']
  ].flatMap(([source, target]) => ['--mount', `type=bind,source=${source},target=${target},readonly`]);
  const output = docker(config, [
    'run',
    '--rm',
    '--network',
    'container:' + service(config, 'postgres').Id,
    '--read-only',
    '--tmpfs',
    '/tmp',
    '--tmpfs',
    '/app/test-results',
    ...mounts,
    '--mount',
    `type=bind,source=${config.directory},target=/reports`,
    'auction-handover-tests:20261110-final',
    'node',
    '/app/scripts/handover/integration-runner.js'
  ]);
  fs.writeFileSync(path.join(config.directory, 'integration.log'), output);
  const report = JSON.parse(fs.readFileSync(path.join(config.directory, 'integration.json'), 'utf8'));
  if (!report.success) throw new Error('Integration assertions did not all pass');
  return { suites: report.numPassedTestSuites, tests: report.numPassedTests, success: true };
}
module.exports = { integration };
