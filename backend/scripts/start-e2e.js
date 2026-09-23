const { spawnSync } = require('child_process');
const path = require('path');
const dotenv = require('dotenv');

const backendRoot = path.resolve(__dirname, '..');

dotenv.config({ path: path.join(backendRoot, '.env') });

function resolveE2eDatabaseUrl() {
  if (process.env.E2E_DATABASE_URL) {
    return process.env.E2E_DATABASE_URL;
  }

  if (!process.env.DATABASE_URL) {
    throw new Error('DATABASE_URL or E2E_DATABASE_URL is required to run E2E tests.');
  }

  const databaseUrl = new URL(process.env.DATABASE_URL);
  databaseUrl.searchParams.set('schema', process.env.E2E_DATABASE_SCHEMA || 'e2e');
  return databaseUrl.toString();
}

function assertSafeE2eDatabaseUrl(databaseUrl) {
  const expectedSchema = process.env.E2E_DATABASE_SCHEMA || 'e2e';
  const schema = new URL(databaseUrl).searchParams.get('schema');

  if (expectedSchema === 'public' || schema !== expectedSchema) {
    throw new Error(
      `E2E database reset requires the dedicated "${expectedSchema}" schema; received "${schema || 'none'}".`
    );
  }

  return databaseUrl;
}

function runNodeScript(scriptPath, args = []) {
  const result = spawnSync(process.execPath, [scriptPath, ...args], {
    cwd: backendRoot,
    env: process.env,
    stdio: 'inherit'
  });

  if (result.status !== 0) {
    process.exit(result.status || 1);
  }
}

process.env.DATABASE_URL = assertSafeE2eDatabaseUrl(resolveE2eDatabaseUrl());
process.env.NODE_ENV = 'test';
process.env.PORT = process.env.PORT || '3100';
process.env.RATE_LIMIT_ENABLED = 'false';
process.env.AUCTION_AUTO_CLOSE_ENABLED = 'false';
process.env.AUCTION_ORDER_PAYMENT_EXPIRY_ENABLED = 'false';
process.env.RENTAL_PAYMENT_EXPIRY_ENABLED = 'false';
process.env.IDEMPOTENCY_CLEANUP_ENABLED = 'false';
process.env.AUTH_EMAIL_OUTBOX_PUBLISHER_ENABLED = 'false';
process.env.AUTH_EMAIL_OUTBOX_CLEANUP_ENABLED = 'false';
process.env.NOTIFICATION_OUTBOX_PUBLISHER_ENABLED = 'false';
process.env.NOTIFICATION_OUTBOX_CLEANUP_ENABLED = 'false';

runNodeScript(path.join(backendRoot, 'node_modules', 'prisma', 'build', 'index.js'), [
  'migrate',
  'reset',
  '--force',
  '--skip-seed'
]);
runNodeScript(path.join(backendRoot, 'prisma', 'seed.js'));

require(path.join(backendRoot, 'src', 'server.js'));
