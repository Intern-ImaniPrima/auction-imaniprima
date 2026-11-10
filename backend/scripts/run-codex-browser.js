const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { spawnSync } = require('node:child_process');
const { assertCodexDatabaseUrl } = require('./run-codex-integration');

const backend = path.resolve(__dirname, '..');
const config = require('dotenv').parse(fs.readFileSync(path.join(backend, '.env')));
const database = assertCodexDatabaseUrl(config.DATABASE_URL);
database.searchParams.set('schema', `codex_e2e_${randomUUID().slice(0, 8)}`);
const frontend = path.resolve(backend, '../frontend');
const result = spawnSync(
  process.execPath,
  [
    path.join(frontend, 'node_modules/@playwright/test/cli.js'),
    'test',
    '--config=playwright.codex.config.ts',
    ...process.argv.slice(2)
  ],
  {
    cwd: frontend,
    stdio: 'inherit',
    env: { ...process.env, ...config, E2E_DATABASE_URL: database.href, NG_BUILD_MAX_WORKERS: '1' }
  }
);
process.exitCode = result.status || (result.error ? 1 : 0);
