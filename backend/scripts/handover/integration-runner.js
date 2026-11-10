const fs = require('node:fs');
const { spawnSync } = require('node:child_process');
const crypto = require('node:crypto');
const secret = require('/app/node_modules/dotenv').parse(fs.readFileSync('/run/secrets/integration'));
const url = new URL(secret.DATABASE_URL);
if (
  url.hostname !== '127.0.0.1' ||
  url.port !== '5432' ||
  url.pathname !== '/auction_ci' ||
  url.search !== '?schema=public'
)
  throw new Error('Integration runner refuses an unexpected database');
Object.assign(process.env, secret, {
  NODE_ENV: 'test',
  CI: 'true',
  AUTH_DELIVERY_PREVIEW_ENABLED: 'false',
  RATE_LIMIT_ENABLED: 'false',
  MAIL_PROVIDER: 'preview',
  STORAGE_PROVIDER: 'local',
  UPLOAD_ROOT: '/tmp/uploads'
});
for (const key of [
  'JWT_ACCESS_SECRET',
  'JWT_REFRESH_SECRET',
  'MFA_ENCRYPTION_SECRET',
  'AUTH_EMAIL_OUTBOX_ENCRYPTION_SECRET'
])
  process.env[key] = crypto.randomBytes(48).toString('hex');
for (const args of [
  ['/app/node_modules/prisma/build/index.js', 'migrate', 'deploy'],
  [
    '/app/node_modules/jest/bin/jest.js',
    '--config',
    'jest.integration.config.js',
    '--runInBand',
    '--cacheDirectory',
    '/tmp/jest',
    '--json',
    '--outputFile',
    '/reports/integration.json'
  ]
]) {
  const result = spawnSync(process.execPath, args, { cwd: '/app', env: process.env, stdio: 'inherit' });
  if (result.error || result.status !== 0) {
    process.exitCode = 1;
    break;
  }
}
