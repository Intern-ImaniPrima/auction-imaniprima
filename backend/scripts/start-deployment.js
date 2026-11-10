const fs = require('node:fs');
const path = require('node:path');
const dotenv = require('dotenv');
const { spawnSync } = require('node:child_process');

const allowed = new Set([
  'DATABASE_URL',
  'JWT_ACCESS_SECRET',
  'JWT_REFRESH_SECRET',
  'MFA_ENCRYPTION_SECRET',
  'AUTH_EMAIL_OUTBOX_ENCRYPTION_SECRET',
  'SMTP_USER',
  'SMTP_PASSWORD',
  'S3_ACCESS_KEY_ID',
  'S3_SECRET_ACCESS_KEY'
]);

function readDeploymentSecrets(filename) {
  if (!filename || !path.isAbsolute(filename))
    throw new Error('An absolute deployment secret file is required');
  const stat = fs.statSync(filename);
  if (!stat.isFile() || stat.size > 32 * 1024) throw new Error('Invalid deployment secret file');
  const values = dotenv.parse(fs.readFileSync(filename));
  if (!values.DATABASE_URL || Object.keys(values).some((key) => !allowed.has(key)))
    throw new Error('Deployment secret file has missing or unsupported fields');
  let database;
  try {
    database = new URL(values.DATABASE_URL);
  } catch {
    throw new Error('Invalid deployment database configuration');
  }
  if (!['postgres:', 'postgresql:'].includes(database.protocol) || !database.password)
    throw new Error('Invalid deployment database configuration');
  return values;
}

function start() {
  const mode = process.argv[2];
  if (!['server', 'migrate'].includes(mode)) throw new Error('Use server or migrate');
  Object.assign(process.env, readDeploymentSecrets(process.env.DEPLOYMENT_SECRETS_FILE));
  process.env.NODE_ENV = 'production';
  if (mode === 'server') return require('../src/server');
  const cli = path.resolve(__dirname, '../node_modules/prisma/build/index.js');
  const result = spawnSync(process.execPath, [cli, 'migrate', 'deploy'], {
    env: process.env,
    stdio: 'inherit'
  });
  if (result.error || result.status !== 0) throw new Error('Migration command failed');
}

if (require.main === module) {
  try {
    start();
  } catch {
    console.error('Deployment startup failed; check secret mounts and validated service configuration.');
    process.exitCode = 1;
  }
}

module.exports = { readDeploymentSecrets };
