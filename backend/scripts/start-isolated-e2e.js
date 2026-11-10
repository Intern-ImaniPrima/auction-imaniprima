const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

function assertIsolatedBrowserDatabase(value) {
  const url = new URL(value);
  const schema = url.searchParams.get('schema');
  if (
    !['postgres:', 'postgresql:'].includes(url.protocol) ||
    !['localhost', '127.0.0.1'].includes(url.hostname) ||
    url.port !== '5434' ||
    url.pathname !== '/auction_imaniprima_codex' ||
    !/^codex_e2e_[a-f0-9]{8}$/.test(schema || '') ||
    [...url.searchParams.keys()].some((key) => key !== 'schema') ||
    url.searchParams.getAll('schema').length !== 1
  ) {
    throw new Error('Browser QA requires a fresh codex_e2e_* schema in the dedicated local Codex database.');
  }
  return url;
}

async function main() {
  const url = assertIsolatedBrowserDatabase(process.env.E2E_DATABASE_URL);
  const backend = path.resolve(__dirname, '..');
  process.chdir(backend);
  process.env.DATABASE_URL = url.href;
  process.env.NODE_ENV = 'test';
  const { PrismaClient } = require('@prisma/client');
  const adminUrl = new URL(url);
  adminUrl.searchParams.set('schema', 'public');
  const admin = new PrismaClient({ datasourceUrl: adminUrl.href });
  try {
    const existing =
      await admin.$queryRaw`SELECT 1 FROM pg_namespace WHERE nspname = ${url.searchParams.get('schema')}`;
    if (existing.length)
      throw new Error('QA schema already exists; refusing to modify it. Start a fresh run.');
  } finally {
    await admin.$disconnect();
  }
  const run = (script, args) => {
    const result = spawnSync(process.execPath, [script, ...args], {
      cwd: backend,
      env: process.env,
      stdio: 'inherit'
    });
    if (result.error || result.status !== 0) throw new Error('Isolated browser setup failed.');
  };
  run(path.join(backend, 'node_modules/prisma/build/index.js'), ['migrate', 'deploy']);
  run(path.join(backend, 'prisma/seed.js'), []);
  fs.mkdirSync(path.resolve(process.env.UPLOAD_ROOT), { recursive: true });
  require('../src/server');
  // Normal test servers disable schedulers; this guarded browser harness needs real delivery.
  const { publishPendingNotifications } = require('../src/modules/notifications/notification-outbox.service');
  let publishing = false;
  const publisher = setInterval(async () => {
    if (publishing) return;
    publishing = true;
    try {
      await publishPendingNotifications();
    } catch {
      process.stderr.write('Isolated QA notification delivery failed.\n');
    } finally {
      publishing = false;
    }
  }, 500);
  publisher.unref();
  process.once('SIGINT', () => clearInterval(publisher));
  process.once('SIGTERM', () => clearInterval(publisher));
}

if (require.main === module)
  main().catch(() => {
    process.stderr.write('Isolated browser setup failed; no database was reset.\n');
    process.exitCode = 1;
  });
module.exports = { assertIsolatedBrowserDatabase };
