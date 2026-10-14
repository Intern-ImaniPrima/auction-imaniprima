const env = require('../../config/env');
const prisma = require('../../config/prisma');
const objectStorage = require('../../utils/storage/object-storage');
const uploadScanner = require('../../utils/upload-scanner');
const { getEncryptionConfigurationStatus } = require('../auth/auth-email-outbox-crypto');
const authEmailService = require('../auth/auth-email.service');

const SERVICE_NAME = 'auction-imaniprima-api';

function elapsedMilliseconds(startedAt) {
  return Number((Number(process.hrtime.bigint() - startedAt) / 1_000_000).toFixed(3));
}

function withTimeout(promise, timeoutMs, dependencyName) {
  let timeoutId;
  const timeout = new Promise((resolve, reject) => {
    timeoutId = setTimeout(() => {
      const error = new Error(`${dependencyName} health check timed out`);
      error.code = 'HEALTH_CHECK_TIMEOUT';
      reject(error);
    }, timeoutMs);
    timeoutId.unref?.();
  });

  return Promise.race([promise, timeout]).finally(() => clearTimeout(timeoutId));
}

function getLiveness() {
  return {
    service: SERVICE_NAME,
    status: 'alive',
    uptime: process.uptime(),
    timestamp: new Date().toISOString()
  };
}

async function checkDatabase({ timeoutMs = env.healthDatabaseTimeoutMs } = {}) {
  const startedAt = process.hrtime.bigint();

  try {
    await withTimeout(prisma.$queryRaw`SELECT 1`, timeoutMs, 'Database');

    return {
      status: 'ok',
      latencyMs: elapsedMilliseconds(startedAt)
    };
  } catch (error) {
    return {
      status: 'error',
      latencyMs: elapsedMilliseconds(startedAt),
      reason: error.code === 'HEALTH_CHECK_TIMEOUT' ? 'timeout' : 'unavailable'
    };
  }
}

async function checkStorage({ timeoutMs = env.healthStorageTimeoutMs, storage = objectStorage } = {}) {
  const startedAt = process.hrtime.bigint();

  try {
    await withTimeout(storage.checkHealth(), timeoutMs, 'Storage');

    return {
      status: 'ok',
      provider: storage.providerName,
      latencyMs: elapsedMilliseconds(startedAt)
    };
  } catch (error) {
    return {
      status: 'error',
      provider: storage.providerName,
      latencyMs: elapsedMilliseconds(startedAt),
      reason: error.code === 'HEALTH_CHECK_TIMEOUT' ? 'timeout' : 'unavailable'
    };
  }
}

async function getReadiness(options = {}) {
  const [database, storage, fileScanner] = await Promise.all([
    checkDatabase(options),
    checkStorage(options),
    uploadScanner.checkHealth()
  ]);
  const authEmail = authEmailService.getConfigurationStatus();
  const authEmailOutbox = getEncryptionConfigurationStatus();
  const ready =
    database.status === 'ok' &&
    storage.status === 'ok' &&
    authEmail.status === 'ok' &&
    authEmailOutbox.status === 'ok' &&
    ['ok', 'disabled'].includes(fileScanner.status);

  return {
    ready,
    data: {
      service: SERVICE_NAME,
      status: ready ? 'ready' : 'not_ready',
      checks: {
        database,
        storage,
        fileScanner,
        authEmail,
        authEmailOutbox
      },
      timestamp: new Date().toISOString()
    }
  };
}

module.exports = {
  checkDatabase,
  checkStorage,
  getLiveness,
  getReadiness
};
