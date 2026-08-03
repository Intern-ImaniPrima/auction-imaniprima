const env = require('../../config/env');
const prisma = require('../../config/prisma');
const {
  getEncryptionConfigurationStatus
} = require('../auth/auth-email-outbox-crypto');
const authEmailService = require('../auth/auth-email.service');

const SERVICE_NAME = 'auction-imaniprima-api';

function elapsedMilliseconds(startedAt) {
  return Number((Number(process.hrtime.bigint() - startedAt) / 1_000_000).toFixed(3));
}

function withTimeout(promise, timeoutMs) {
  let timeoutId;
  const timeout = new Promise((resolve, reject) => {
    timeoutId = setTimeout(() => {
      const error = new Error('Database health check timed out');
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
    await withTimeout(prisma.$queryRaw`SELECT 1`, timeoutMs);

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

async function getReadiness(options = {}) {
  const database = await checkDatabase(options);
  const authEmail = authEmailService.getConfigurationStatus();
  const authEmailOutbox = getEncryptionConfigurationStatus();
  const ready =
    database.status === 'ok' &&
    authEmail.status === 'ok' &&
    authEmailOutbox.status === 'ok';

  return {
    ready,
    data: {
      service: SERVICE_NAME,
      status: ready ? 'ready' : 'not_ready',
      checks: {
        database,
        authEmail,
        authEmailOutbox
      },
      timestamp: new Date().toISOString()
    }
  };
}

module.exports = {
  checkDatabase,
  getLiveness,
  getReadiness
};
