const env = require('../../config/env');
const prisma = require('../../config/prisma');
const objectStorage = require('../../utils/storage/object-storage');
const uploadScanner = require('../../utils/upload-scanner');
const { getEncryptionConfigurationStatus } = require('../auth/auth-email-outbox-crypto');
const authEmailService = require('../auth/auth-email.service');

const SERVICE_NAME = 'auction-imaniprima-api';

let dbCache = null;
let dbInFlight = null;
let readinessCache = null;
let readinessInFlight = null;

function resolveCacheTtlMs(options = {}) {
  if (options.cacheTtlMs !== undefined) {
    return Math.max(0, Number(options.cacheTtlMs) || 0);
  }
  const configured = Number(env.healthCacheTtlMs);
  return Number.isFinite(configured) && configured >= 0 ? configured : 5000;
}

function resetHealthCache() {
  dbCache = null;
  dbInFlight = null;
  readinessCache = null;
  readinessInFlight = null;
}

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

async function runDatabaseCheck({ timeoutMs = env.healthDatabaseTimeoutMs } = {}) {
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

async function checkDatabase(options = {}) {
  const ttlMs = resolveCacheTtlMs(options);
  const useCache = ttlMs > 0 && options.timeoutMs === undefined;
  const now = Date.now();

  if (useCache && dbCache && dbCache.expiresAt > now) {
    return dbCache.value;
  }

  if (useCache && dbInFlight) {
    return dbInFlight;
  }

  const pending = runDatabaseCheck(options).then((result) => {
    if (useCache) {
      dbCache = { value: result, expiresAt: Date.now() + ttlMs };
    }
    return result;
  });

  if (!useCache) {
    return pending;
  }

  dbInFlight = pending.finally(() => {
    dbInFlight = null;
  });
  return dbInFlight;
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

async function runReadinessCheck(options = {}) {
  const [database, storage, fileScanner] = await Promise.all([
    runDatabaseCheck(options),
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

async function getReadiness(options = {}) {
  const ttlMs = resolveCacheTtlMs(options);
  const useCache = ttlMs > 0 && !options.storage && options.timeoutMs === undefined;
  const now = Date.now();

  if (useCache && readinessCache && readinessCache.expiresAt > now) {
    return readinessCache.value;
  }

  if (useCache && readinessInFlight) {
    return readinessInFlight;
  }

  const pending = runReadinessCheck(options).then((result) => {
    if (useCache) {
      readinessCache = { value: result, expiresAt: Date.now() + ttlMs };
    }
    return result;
  });

  if (!useCache) {
    return pending;
  }

  readinessInFlight = pending.finally(() => {
    readinessInFlight = null;
  });
  return readinessInFlight;
}

module.exports = {
  checkDatabase,
  checkStorage,
  getLiveness,
  getReadiness,
  resetHealthCache
};
