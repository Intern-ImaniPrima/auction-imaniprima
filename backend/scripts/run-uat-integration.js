const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const dotenv = require('dotenv');
const { randomBytes, randomUUID } = require('node:crypto');
const { parseIntegrationOptions } = require('./uat-integration-options');

const options = parseIntegrationOptions(process.argv.slice(2));
for (const filename of options.files) {
  if (!fs.statSync(path.join(__dirname, '../integration-tests', filename)).isFile()) {
    throw new Error('Requested integration test is not a file.');
  }
}

const root = path.resolve(__dirname, '../..');
const config = dotenv.parse(fs.readFileSync(path.join(root, '.env.uat')));
if (
  config.COMPOSE_PROJECT_NAME !== 'auction_imaniprima_uat' ||
  config.POSTGRES_DB !== 'auction_imaniprima_uat' ||
  config.POSTGRES_USER !== 'auction_uat' ||
  config.POSTGRES_PORT !== '5435' ||
  !config.POSTGRES_PASSWORD
) {
  throw new Error('Integration tests require the dedicated local UAT configuration.');
}

function run(command, args, options = {}) {
  const result = spawnSync(command, args, { cwd: root, encoding: 'utf8', ...options });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`Integration command failed (exit ${result.status}).`);
  }
  return result.stdout;
}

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
const postgres = [...compose, 'exec', '-T', 'postgres'];
const database = 'auction_imaniprima_integration';
const exists = run('docker', [
  ...postgres,
  'psql',
  '-U',
  'auction_uat',
  '-d',
  'postgres',
  '-Atc',
  `SELECT 1 FROM pg_database WHERE datname = '${database}'`
]).trim();
if (!exists) run('docker', [...postgres, 'createdb', '-U', 'auction_uat', database]);

const backend = path.join(root, 'backend');
const reportDirectory = path.join(backend, 'test-results/uat-integration');
fs.mkdirSync(reportDirectory, { recursive: true });
const reportPath = path.join(reportDirectory, `${Date.now()}-${randomUUID()}.json`);
const env = {
  ...process.env,
  NODE_ENV: 'test',
  DATABASE_URL: `postgresql://auction_uat:${encodeURIComponent(config.POSTGRES_PASSWORD)}@127.0.0.1:5435/${database}?schema=public`,
  STORAGE_PROVIDER: 'local',
  UPLOAD_ROOT: path.join(backend, 'test-results/uat-integration-uploads')
};
// The application image may predate the working tree. Test the current migrations,
// not a cached image's migration directory, against the isolated integration DB.
run(process.execPath, [path.join(backend, 'node_modules/prisma/build/index.js'), 'migrate', 'deploy'], {
  cwd: backend,
  env,
  stdio: 'inherit'
});
const runtimeMode = options.runtime;
const role = `auction_it_runtime_${randomUUID().replaceAll('-', '')}`;
const password = randomBytes(32).toString('hex');
let created = false;
try {
  if (runtimeMode) {
    // The role and grants exist only for the disposable integration identity, never the UAT app role.
    run(
      'docker',
      [
        ...compose,
        'exec',
        '-T',
        '-e',
        'AUCTION_TEST_PASSWORD',
        'postgres',
        'psql',
        '--no-psqlrc',
        '-U',
        'auction_uat',
        '-d',
        database,
        '-v',
        'ON_ERROR_STOP=1',
        '-f',
        '-'
      ],
      {
        input: `\\getenv test_password AUCTION_TEST_PASSWORD
BEGIN;
SELECT format('CREATE ROLE ${role} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS PASSWORD %L', :'test_password') \\gexec
REVOKE CREATE, TEMPORARY ON DATABASE ${database} FROM PUBLIC;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT CONNECT ON DATABASE ${database} TO ${role};
GRANT USAGE ON SCHEMA public TO ${role};
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO ${role};
REVOKE ALL ON public._prisma_migrations FROM ${role};
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO ${role};
COMMIT;
`,
        env: { ...process.env, AUCTION_TEST_PASSWORD: password }
      }
    );
    created = true;
    env.DATABASE_URL = `postgresql://${role}:${password}@127.0.0.1:5435/${database}?schema=public`;
  }
  run(
    process.execPath,
    [
      path.join(backend, 'node_modules/jest/bin/jest.js'),
      '--config',
      'jest.integration.config.js',
      '--runInBand',
      '--json',
      '--outputFile',
      reportPath,
      ...(options.files.length
        ? ['--runTestsByPath', ...options.files.map((filename) => path.join('integration-tests', filename))]
        : [])
    ],
    { cwd: backend, env, stdio: 'inherit' }
  );
} finally {
  if (created) {
    run(
      'docker',
      [
        ...postgres,
        'psql',
        '--no-psqlrc',
        '-U',
        'auction_uat',
        '-d',
        database,
        '-v',
        'ON_ERROR_STOP=1',
        '-f',
        '-'
      ],
      {
        input: `BEGIN; DROP OWNED BY ${role}; DROP ROLE ${role}; COMMIT;`
      }
    );
  }
}
process.stdout.write(`UAT_INTEGRATION=PASS MODE=${runtimeMode ? 'restricted-runtime' : 'administrator'}\n`);
process.stdout.write(`REPORT=${path.relative(root, reportPath)}\n`);
