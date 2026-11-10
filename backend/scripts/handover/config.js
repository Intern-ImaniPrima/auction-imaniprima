const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const dotenv = require('dotenv');

const root = path.resolve(__dirname, '../../..');
const home = path.join(root, 'test-results/handover');
const projectPattern = /^auction_handover_(rehearsal|restore_[a-f0-9]{8})$/;
const hash = (filename) => crypto.createHash('sha256').update(fs.readFileSync(filename)).digest('hex');

function contained(filename) {
  const resolved = path.resolve(filename);
  const relative = path.relative(home, resolved);
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative))
    throw new Error('Handover files must stay within the isolated rehearsal directory');
  return resolved;
}

function write(filename, value) {
  fs.writeFileSync(contained(filename), value, { flag: 'wx', mode: 0o600 });
}

function prepare({ project = 'auction_handover_rehearsal', source = null, port = 4416 } = {}) {
  if (!projectPattern.test(project) || ![4416, 4417].includes(port))
    throw new Error('Invalid rehearsal identity');
  const directory = contained(path.join(home, project));
  fs.mkdirSync(directory, { recursive: true });
  if (fs.existsSync(path.join(directory, 'config.json'))) throw new Error('Rehearsal is already prepared');
  const files = {};
  for (const name of ['admin', 'runtime', 'migration']) {
    files[name] = path.join(directory, name + '.secret');
    write(files[name], source ? fs.readFileSync(source.files[name]) : crypto.randomBytes(32).toString('hex'));
  }
  files.backend = path.join(directory, 'backend.secret');
  files.migrate = path.join(directory, 'migration-env.secret');
  const password = (name) => fs.readFileSync(files[name], 'utf8');
  write(
    files.backend,
    source
      ? fs.readFileSync(source.files.backend)
      : [
          `DATABASE_URL=postgresql://marketplace_runtime:${password('runtime')}@postgres:5432/marketplace?schema=public`,
          ...[
            'JWT_ACCESS_SECRET',
            'JWT_REFRESH_SECRET',
            'MFA_ENCRYPTION_SECRET',
            'AUTH_EMAIL_OUTBOX_ENCRYPTION_SECRET'
          ].map((name) => `${name}=${crypto.randomBytes(48).toString('hex')}`)
        ].join('\n')
  );
  write(
    files.migrate,
    `DATABASE_URL=postgresql://marketplace_migrator:${password('migration')}@postgres:5432/marketplace?schema=public\n`
  );
  const variables = {
    BACKEND_IMAGE: 'auction-handover-backend:20261110-final',
    MIGRATE_IMAGE: 'auction-handover-migrate:20261110-final2',
    FRONTEND_IMAGE: 'auction-handover-frontend:20261110',
    POSTGRES_IMAGE: 'auction-handover-postgres:20261110',
    ANTIVIRUS_IMAGE: 'auction-handover-antivirus:20261110',
    DEPLOYMENT_PROFILE: 'local-uat',
    STORAGE_PROVIDER: 'local',
    PASSWORD_BREACH_PROVIDER: 'local',
    MFA_ADMIN_REQUIRED: 'false',
    FRONTEND_PORT: String(port),
    FRONTEND_BASE_URL: `http://127.0.0.1:${port}`,
    SMTP_HOST: 'mailpit',
    SMTP_PORT: '1025',
    SMTP_SECURE: 'false',
    MAIL_FROM_ADDRESS: 'qa@example.test',
    DATABASE_ADMIN_PASSWORD_FILE: files.admin,
    DATABASE_RUNTIME_PASSWORD_FILE: files.runtime,
    DATABASE_MIGRATION_PASSWORD_FILE: files.migration,
    BACKEND_SECRETS_FILE: files.backend,
    MIGRATION_SECRETS_FILE: files.migrate
  };
  const config = { project, directory, files, variables, port, createdAt: new Date().toISOString() };
  config.envFile = path.join(directory, '.env');
  write(
    config.envFile,
    Object.entries(variables)
      .map(([key, value]) => `${key}=${JSON.stringify(value.replace(/\\/g, '/'))}`)
      .join('\n')
  );
  write(path.join(directory, 'config.json'), JSON.stringify(config, null, 2));
  return config;
}

function load(project = 'auction_handover_rehearsal') {
  if (!projectPattern.test(project)) throw new Error('Unknown rehearsal project');
  const filename = contained(path.join(home, project, 'config.json'));
  const config = JSON.parse(fs.readFileSync(filename, 'utf8'));
  if (
    config.project !== project ||
    config.directory !== path.dirname(filename) ||
    config.variables.DEPLOYMENT_PROFILE !== 'local-uat' ||
    config.variables.STORAGE_PROVIDER !== 'local' ||
    config.variables.FRONTEND_BASE_URL !== `http://127.0.0.1:${config.port}` ||
    ![4416, 4417].includes(config.port)
  )
    throw new Error('Rehearsal configuration does not match its private identity');
  for (const filename of [...Object.values(config.files), config.envFile]) {
    contained(filename);
    if (path.dirname(filename) !== config.directory)
      throw new Error('Secret mount belongs to another project');
  }
  const actual = dotenv.parse(fs.readFileSync(config.envFile));
  for (const [key, value] of Object.entries(config.variables)) {
    if (actual[key] !== value.replace(/\\/g, '/'))
      throw new Error('Rehearsal environment differs from its recorded configuration');
  }
  return config;
}

function refreshImages(config) {
  config.variables.BACKEND_IMAGE = 'auction-handover-backend:20261110-final';
  config.variables.MIGRATE_IMAGE = 'auction-handover-migrate:20261110-final2';
  config.variables.POSTGRES_IMAGE = 'auction-handover-postgres:20261110';
  config.variables.ANTIVIRUS_IMAGE = 'auction-handover-antivirus:20261110';
  fs.writeFileSync(
    config.envFile,
    Object.entries(config.variables)
      .map(([key, value]) => `${key}=${JSON.stringify(value.replace(/\\/g, '/'))}`)
      .join('\n'),
    { mode: 0o600 }
  );
  fs.writeFileSync(path.join(config.directory, 'config.json'), JSON.stringify(config, null, 2), {
    mode: 0o600
  });
}

module.exports = { root, home, hash, contained, prepare, load, refreshImages };
