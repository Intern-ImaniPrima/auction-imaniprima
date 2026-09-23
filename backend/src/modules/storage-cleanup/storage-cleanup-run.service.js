const crypto = require('crypto');
const os = require('os');

const env = require('../../config/env');
const prisma = require('../../config/prisma');
const {
  STORAGE_CLEANUP_MODES,
  STORAGE_CLEANUP_NAMESPACES,
  STORAGE_CLEANUP_RUN_STATUSES,
  STORAGE_CLEANUP_TRIGGERS
} = require('../../constants/storage-cleanup');
const HttpError = require('../../utils/http-error');
const logger = require('../../utils/logger');
const {
  serializeStorageCleanupRun,
  storageCleanupRunActorInclude
} = require('./storage-cleanup-run.serializer');

const LEASE_EXPIRED_FAILURE_CODE = 'STORAGE_CLEANUP_LEASE_EXPIRED';
const LEASE_LOST_FAILURE_CODE = 'STORAGE_CLEANUP_LEASE_LOST';
const PROCESS_WORKER_ID = `${os.hostname()}:${process.pid}:${crypto.randomUUID()}`.slice(0, 100);
const runtimeStates = new Map();

function assertEnumValue(value, allowedValues, name) {
  if (!allowedValues.includes(value)) {
    throw new TypeError(`${name} is invalid`);
  }
}

function assertPositiveInteger(value, name) {
  if (!Number.isInteger(value) || value <= 0) {
    throw new TypeError(`${name} must be a positive integer`);
  }
}

function assertValidDate(value, name) {
  if (!(value instanceof Date) || Number.isNaN(value.getTime())) {
    throw new TypeError(`${name} must be a valid Date`);
  }
}

function assertRunOptions({
  namespace,
  mode,
  trigger,
  actorId,
  minimumAgeHours,
  batchSize,
  now,
  cleanup,
  workerId,
  leaseDurationMs,
  heartbeatIntervalMs,
  clock
}) {
  assertEnumValue(namespace, Object.values(STORAGE_CLEANUP_NAMESPACES), 'namespace');
  assertEnumValue(mode, Object.values(STORAGE_CLEANUP_MODES), 'mode');
  assertEnumValue(trigger, Object.values(STORAGE_CLEANUP_TRIGGERS), 'trigger');

  if (trigger === STORAGE_CLEANUP_TRIGGERS.ADMIN && !actorId) {
    throw new TypeError('actorId is required for an admin cleanup');
  }

  if (trigger === STORAGE_CLEANUP_TRIGGERS.SCHEDULED && mode !== STORAGE_CLEANUP_MODES.DELETE) {
    throw new TypeError('scheduled cleanup must use DELETE mode');
  }

  if (!Number.isFinite(minimumAgeHours) || minimumAgeHours <= 0) {
    throw new TypeError('minimumAgeHours must be a positive number');
  }

  if (!Number.isInteger(batchSize) || batchSize <= 0 || batchSize > 10_000) {
    throw new TypeError('batchSize must be an integer between 1 and 10000');
  }

  assertValidDate(now, 'now');

  if (typeof cleanup !== 'function') {
    throw new TypeError('cleanup must be a function');
  }

  if (typeof workerId !== 'string' || !workerId.trim() || workerId.length > 100) {
    throw new TypeError('workerId must be a non-empty string up to 100 characters');
  }

  assertPositiveInteger(leaseDurationMs, 'leaseDurationMs');
  assertPositiveInteger(heartbeatIntervalMs, 'heartbeatIntervalMs');

  if (heartbeatIntervalMs >= leaseDurationMs) {
    throw new TypeError('heartbeatIntervalMs must be less than leaseDurationMs');
  }

  if (typeof clock !== 'function') {
    throw new TypeError('clock must be a function');
  }
}

function getRuntimeState(namespace) {
  if (!runtimeStates.has(namespace)) {
    runtimeStates.set(namespace, {
      currentRunStartedAt: null,
      currentRunLeaseExpiresAt: null,
      lastRun: null
    });
  }

  return runtimeStates.get(namespace);
}

function failureCode(error) {
  if (typeof error?.code === 'string' && /^[A-Z0-9_]{1,100}$/.test(error.code)) {
    return error.code;
  }

  return 'STORAGE_CLEANUP_FAILED';
}

function createLeaseLostError() {
  const error = new HttpError(409, 'Storage cleanup lease ownership was lost');
  error.code = LEASE_LOST_FAILURE_CODE;
  return error;
}

function resultUpdateData(result) {
  return {
    cutoff: result.cutoff,
    scanned: result.scanned,
    eligible: result.eligible,
    orphaned: result.orphaned,
    planned: result.planned,
    attempted: result.attempted,
    deleted: result.deleted,
    alreadyMissing: result.alreadyMissing,
    failed: result.failed,
    deferred: result.deferred
  };
}

function statusForResult(result) {
  return result.failed > 0 ? STORAGE_CLEANUP_RUN_STATUSES.PARTIAL : STORAGE_CLEANUP_RUN_STATUSES.SUCCEEDED;
}

function leaseExpiry(now, leaseDurationMs) {
  return new Date(now.getTime() + leaseDurationMs);
}

async function recoverExpiredRuns({ now = new Date(), namespace, database = prisma } = {}) {
  assertValidDate(now, 'now');
  if (namespace) {
    assertEnumValue(namespace, Object.values(STORAGE_CLEANUP_NAMESPACES), 'namespace');
  }

  const where = {
    status: STORAGE_CLEANUP_RUN_STATUSES.RUNNING,
    leaseExpiresAt: {
      lte: now
    }
  };
  if (namespace) where.namespace = namespace;

  const recovery = await database.storageCleanupRun.updateMany({
    where,
    data: {
      status: STORAGE_CLEANUP_RUN_STATUSES.FAILED,
      completedAt: now,
      failureCode: LEASE_EXPIRED_FAILURE_CODE
    }
  });

  return {
    recovered: recovery.count,
    completedAt: now
  };
}

async function renewLease({ runId, workerId, now, leaseDurationMs, database = prisma }) {
  assertValidDate(now, 'now');
  assertPositiveInteger(leaseDurationMs, 'leaseDurationMs');
  const nextLeaseExpiresAt = leaseExpiry(now, leaseDurationMs);
  const renewal = await database.storageCleanupRun.updateMany({
    where: {
      id: runId,
      workerId,
      status: STORAGE_CLEANUP_RUN_STATUSES.RUNNING,
      leaseExpiresAt: {
        gt: now
      }
    },
    data: {
      heartbeatAt: now,
      leaseExpiresAt: nextLeaseExpiresAt
    }
  });

  return {
    renewed: renewal.count === 1,
    heartbeatAt: now,
    leaseExpiresAt: nextLeaseExpiresAt
  };
}

function createLeaseGuard({
  runId,
  workerId,
  initialLeaseExpiresAt,
  leaseDurationMs,
  heartbeatIntervalMs,
  database,
  clock,
  state
}) {
  let currentLeaseExpiresAt = initialLeaseExpiresAt;
  let leaseLost = false;
  let stopped = false;
  let pendingHeartbeat = null;

  function assertLease() {
    const currentTime = clock();
    assertValidDate(currentTime, 'clock result');

    if (leaseLost || currentTime.getTime() >= currentLeaseExpiresAt.getTime()) {
      throw createLeaseLostError();
    }
  }

  async function heartbeat() {
    if (stopped || pendingHeartbeat) return pendingHeartbeat;

    const heartbeatAt = clock();
    assertValidDate(heartbeatAt, 'clock result');
    pendingHeartbeat = renewLease({
      runId,
      workerId,
      now: heartbeatAt,
      leaseDurationMs,
      database
    })
      .then((renewal) => {
        if (!renewal.renewed) {
          leaseLost = true;
          return;
        }

        currentLeaseExpiresAt = renewal.leaseExpiresAt;
        state.currentRunLeaseExpiresAt = renewal.leaseExpiresAt;
      })
      .catch((error) => {
        const failureObservedAt = clock();
        assertValidDate(failureObservedAt, 'clock result');
        if (failureObservedAt.getTime() >= currentLeaseExpiresAt.getTime()) {
          leaseLost = true;
        }

        if (process.env.NODE_ENV !== 'test') {
          logger.warn('storage_cleanup_heartbeat_failed', {
            runId,
            error: logger.serializeError(error)
          });
        }
      })
      .finally(() => {
        pendingHeartbeat = null;
      });

    return pendingHeartbeat;
  }

  const intervalId = setInterval(() => void heartbeat(), heartbeatIntervalMs);
  intervalId.unref?.();

  async function stop() {
    if (!stopped) {
      stopped = true;
      clearInterval(intervalId);
    }

    if (pendingHeartbeat) await pendingHeartbeat;
  }

  return {
    assertLease,
    heartbeat,
    stop
  };
}

async function findRun(database, runId) {
  return database.storageCleanupRun.findUnique({
    where: { id: runId },
    include: storageCleanupRunActorInclude
  });
}

async function persistFailure({ database, runId, workerId, error, completedAt }) {
  try {
    await database.storageCleanupRun.updateMany({
      where: {
        id: runId,
        workerId,
        status: STORAGE_CLEANUP_RUN_STATUSES.RUNNING
      },
      data: {
        status: STORAGE_CLEANUP_RUN_STATUSES.FAILED,
        completedAt,
        failureCode: failureCode(error),
        leaseExpiresAt: null
      }
    });

    return findRun(database, runId);
  } catch (persistenceError) {
    if (process.env.NODE_ENV !== 'test') {
      logger.error('storage_cleanup_failure_persistence_failed', {
        runId,
        error: logger.serializeError(persistenceError)
      });
    }

    return null;
  }
}

async function completeRun({ database, runId, workerId, result, completedAt }) {
  const completion = await database.storageCleanupRun.updateMany({
    where: {
      id: runId,
      workerId,
      status: STORAGE_CLEANUP_RUN_STATUSES.RUNNING,
      leaseExpiresAt: {
        gt: completedAt
      }
    },
    data: {
      status: statusForResult(result),
      completedAt,
      failureCode: null,
      leaseExpiresAt: null,
      ...resultUpdateData(result)
    }
  });

  if (completion.count !== 1) {
    throw createLeaseLostError();
  }

  const completedRun = await findRun(database, runId);
  if (!completedRun) {
    throw new Error('Completed storage cleanup run could not be loaded');
  }

  return completedRun;
}

async function createRun({
  namespace,
  mode,
  trigger,
  actorId,
  minimumAgeHours,
  batchSize,
  now,
  workerId,
  leaseExpiresAt,
  database
}) {
  try {
    return await database.storageCleanupRun.create({
      data: {
        namespace,
        mode,
        trigger,
        actorId,
        workerId,
        heartbeatAt: now,
        leaseExpiresAt,
        minimumAgeHours,
        batchSize,
        startedAt: now
      }
    });
  } catch (error) {
    if (error?.code === 'P2002') {
      throw new HttpError(409, `Storage cleanup for ${namespace.toLowerCase()} is already running`);
    }

    throw error;
  }
}

async function executeRun({
  namespace,
  mode,
  trigger,
  actorId = null,
  minimumAgeHours,
  batchSize,
  now = new Date(),
  cleanup,
  database = prisma,
  clock = () => new Date(),
  workerId = PROCESS_WORKER_ID,
  leaseDurationMs = env.storageCleanupLeaseDurationMs,
  heartbeatIntervalMs = env.storageCleanupHeartbeatIntervalMs
}) {
  assertRunOptions({
    namespace,
    mode,
    trigger,
    actorId,
    minimumAgeHours,
    batchSize,
    now,
    cleanup,
    workerId,
    leaseDurationMs,
    heartbeatIntervalMs,
    clock
  });

  const state = getRuntimeState(namespace);
  if (state.currentRunStartedAt) {
    throw new HttpError(409, `Storage cleanup for ${namespace.toLowerCase()} is already running`);
  }

  state.currentRunStartedAt = now;
  state.currentRunLeaseExpiresAt = null;
  let createdRun = null;
  let leaseGuard = null;

  try {
    await recoverExpiredRuns({ now, namespace, database });
    const initialLeaseExpiresAt = leaseExpiry(now, leaseDurationMs);
    createdRun = await createRun({
      namespace,
      mode,
      trigger,
      actorId,
      minimumAgeHours,
      batchSize,
      now,
      workerId,
      leaseExpiresAt: initialLeaseExpiresAt,
      database
    });
    state.currentRunLeaseExpiresAt = initialLeaseExpiresAt;
    leaseGuard = createLeaseGuard({
      runId: createdRun.id,
      workerId,
      initialLeaseExpiresAt,
      leaseDurationMs,
      heartbeatIntervalMs,
      database,
      clock,
      state
    });

    const result = await cleanup({
      dryRun: mode === STORAGE_CLEANUP_MODES.DRY_RUN,
      assertLease: leaseGuard.assertLease
    });
    await leaseGuard.stop();
    leaseGuard.assertLease();
    const completedAt = clock();
    assertValidDate(completedAt, 'clock result');
    const completedRun = await completeRun({
      database,
      runId: createdRun.id,
      workerId,
      result,
      completedAt
    });
    const serializedRun = serializeStorageCleanupRun(completedRun);
    state.lastRun = serializedRun;

    return serializedRun;
  } catch (error) {
    await leaseGuard?.stop();

    if (createdRun) {
      const completedAt = clock();
      assertValidDate(completedAt, 'clock result');
      const failedRun = await persistFailure({
        database,
        runId: createdRun.id,
        workerId,
        error,
        completedAt
      });

      if (failedRun) {
        state.lastRun = serializeStorageCleanupRun(failedRun);
      }
    }

    throw error;
  } finally {
    await leaseGuard?.stop();
    state.currentRunStartedAt = null;
    state.currentRunLeaseExpiresAt = null;
  }
}

function getRuntimeStatus(namespace) {
  assertEnumValue(namespace, Object.values(STORAGE_CLEANUP_NAMESPACES), 'namespace');
  const state = getRuntimeState(namespace);

  return {
    status: state.currentRunStartedAt
      ? STORAGE_CLEANUP_RUN_STATUSES.RUNNING
      : state.lastRun?.status || 'NEVER_RUN',
    currentRunStartedAt: state.currentRunStartedAt,
    currentRunLeaseExpiresAt: state.currentRunLeaseExpiresAt,
    lastRun: state.lastRun
      ? {
          id: state.lastRun.id,
          mode: state.lastRun.mode,
          trigger: state.lastRun.trigger,
          status: state.lastRun.status,
          startedAt: state.lastRun.startedAt,
          completedAt: state.lastRun.completedAt,
          failureCode: state.lastRun.failureCode,
          result: state.lastRun.result ? { ...state.lastRun.result } : null
        }
      : null
  };
}

function toCleanupStatus(run) {
  if (!run) {
    return {
      status: 'NEVER_RUN',
      currentRunStartedAt: null,
      currentRunLeaseExpiresAt: null,
      lastRun: null
    };
  }

  const serializedRun = serializeStorageCleanupRun(run);
  if (serializedRun.status === STORAGE_CLEANUP_RUN_STATUSES.RUNNING) {
    return {
      status: serializedRun.status,
      currentRunStartedAt: serializedRun.startedAt,
      currentRunLeaseExpiresAt: serializedRun.lease?.expiresAt || null,
      lastRun: null
    };
  }

  return {
    status: serializedRun.status,
    currentRunStartedAt: null,
    currentRunLeaseExpiresAt: null,
    lastRun: {
      id: serializedRun.id,
      mode: serializedRun.mode,
      trigger: serializedRun.trigger,
      status: serializedRun.status,
      startedAt: serializedRun.startedAt,
      completedAt: serializedRun.completedAt,
      failureCode: serializedRun.failureCode,
      result: serializedRun.result
    }
  };
}

async function getLatestByNamespaces(namespaces, database = prisma) {
  const entries = await Promise.all(
    namespaces.map(async (namespace) => {
      assertEnumValue(namespace, Object.values(STORAGE_CLEANUP_NAMESPACES), 'namespace');
      const run = await database.storageCleanupRun.findFirst({
        where: { namespace },
        orderBy: [{ startedAt: 'desc' }, { id: 'desc' }]
      });

      return [namespace, run];
    })
  );

  return Object.fromEntries(entries);
}

async function listRuns(query, database = prisma) {
  const page = query.page || 1;
  const limit = query.limit || 20;
  const where = {};

  for (const field of ['namespace', 'mode', 'trigger', 'status']) {
    if (query[field]) where[field] = query[field];
  }

  const [total, runs] = await database.$transaction([
    database.storageCleanupRun.count({ where }),
    database.storageCleanupRun.findMany({
      where,
      orderBy: [{ startedAt: 'desc' }, { id: 'desc' }],
      skip: (page - 1) * limit,
      take: limit,
      include: storageCleanupRunActorInclude
    })
  ]);

  return {
    items: runs.map(serializeStorageCleanupRun),
    meta: {
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit)
    }
  };
}

module.exports = {
  LEASE_EXPIRED_FAILURE_CODE,
  LEASE_LOST_FAILURE_CODE,
  executeRun,
  getLatestByNamespaces,
  getRuntimeStatus,
  listRuns,
  recoverExpiredRuns,
  renewLease,
  toCleanupStatus
};
