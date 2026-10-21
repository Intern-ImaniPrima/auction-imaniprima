const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const dotenv = require('dotenv');
const { assertFixtureDatabase } = require('../integration-tests/support/fixture-roles');
const { parseIntegrationOptions } = require('./uat-integration-options');

function assertCodexDatabaseUrl(value) {
  const database = new URL(value);
  assertFixtureDatabase({ NODE_ENV: 'test', DATABASE_URL: value });
  if (database.pathname !== '/auction_imaniprima_codex' || database.port !== '5434') {
    throw new Error('This runner accepts only the dedicated local Codex database on port 5434.');
  }
  if ([...database.searchParams.keys()].some((key) => key !== 'schema')) {
    throw new Error('Unexpected database connection parameters.');
  }
  database.hostname = '127.0.0.1';
  return database;
}

async function main(argv = process.argv.slice(2)) {
  const options = parseIntegrationOptions(argv);
  if (options.runtime) throw new Error('Use the UAT runner for restricted-runtime acceptance.');
  const backend = path.resolve(__dirname, '..');
  const config = dotenv.parse(fs.readFileSync(path.join(backend, '.env')));
  const database = assertCodexDatabaseUrl(config.DATABASE_URL);
  for (const filename of options.files) {
    if (!fs.statSync(path.join(backend, 'integration-tests', filename)).isFile()) {
      throw new Error('Requested integration test is not a file.');
    }
  }

  const { PrismaClient } = require('@prisma/client');
  const adminUrl = new URL(database);
  adminUrl.pathname = '/postgres';
  adminUrl.searchParams.set('connection_limit', '1');
  const admin = new PrismaClient({ datasources: { db: { url: adminUrl.href } }, log: [] });
  const reportDirectory = path.join(backend, 'test-results', 'codex-integration', randomUUID());
  try {
    // One runner per Codex DB; this never locks application rows in the main DB.
    const [lock] = await admin.$queryRaw`SELECT pg_try_advisory_lock(20301020, 5434) AS acquired`;
    if (!lock.acquired) throw new Error('Another Codex integration runner is already active.');
    const existing = await admin.$queryRaw`
      SELECT datname FROM pg_database WHERE datname = 'auction_imaniprima_codex'
    `;
    if (!existing.length) {
      await admin.$executeRawUnsafe('CREATE DATABASE auction_imaniprima_codex');
    }
    fs.mkdirSync(reportDirectory, { recursive: true });
    const env = {
      ...process.env,
      ...config,
      NODE_ENV: 'test',
      DATABASE_URL: database.href,
      STORAGE_PROVIDER: 'local',
      UPLOAD_ROOT: path.join(reportDirectory, 'uploads')
    };
    function run(script, args) {
      const result = spawnSync(process.execPath, [script, ...args], {
        cwd: backend,
        env,
        stdio: 'inherit'
      });
      if (result.error || result.status !== 0) throw new Error('Codex integration command failed.');
    }
    run(path.join(backend, 'node_modules/prisma/build/index.js'), ['migrate', 'deploy']);
    run(path.join(backend, 'node_modules/jest/bin/jest.js'), [
      '--config',
      'jest.integration.config.js',
      '--runInBand',
      '--json',
      '--outputFile',
      path.join(reportDirectory, 'results.json'),
      ...(options.files.length
        ? ['--runTestsByPath', ...options.files.map((file) => path.join(backend, 'integration-tests', file))]
        : [])
    ]);
    process.stdout.write(`CODEX_INTEGRATION=PASS\nREPORT=${path.relative(backend, reportDirectory)}\n`);
  } finally {
    await admin.$disconnect();
  }
}

if (require.main === module) {
  main().catch(() => {
    process.stderr.write('CODEX_INTEGRATION=FAIL (configuration, migration or test failure)\n');
    process.exitCode = 1;
  });
}

module.exports = { assertCodexDatabaseUrl, main };
