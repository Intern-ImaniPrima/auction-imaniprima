jest.mock('../../../config/prisma', () => ({
  $transaction: jest.fn(),
  storageCleanupRun: {
    count: jest.fn(),
    create: jest.fn(),
    findFirst: jest.fn(),
    findMany: jest.fn(),
    findUnique: jest.fn(),
    updateMany: jest.fn()
  }
}));

jest.mock('../../../utils/logger', () => ({
  error: jest.fn(),
  warn: jest.fn(),
  serializeError: jest.fn((error) => ({ message: error.message }))
}));

const prisma = require('../../../config/prisma');
const {
  STORAGE_CLEANUP_MODES,
  STORAGE_CLEANUP_NAMESPACES,
  STORAGE_CLEANUP_RUN_STATUSES,
  STORAGE_CLEANUP_TRIGGERS
} = require('../../../constants/storage-cleanup');
const storageCleanupRunService = require('../storage-cleanup-run.service');

const runId = '11111111-1111-4111-8111-111111111111';
const actorId = '22222222-2222-4222-8222-222222222222';
const workerId = 'test-worker-a';
const startedAt = new Date('2026-08-03T12:00:00.000Z');
const completedAt = new Date('2026-08-03T12:00:01.000Z');
const initialLeaseExpiresAt = new Date('2026-08-03T12:01:00.000Z');
const leaseDurationMs = 60_000;
const heartbeatIntervalMs = 15_000;

function cleanupResult(overrides = {}) {
  return {
    scanned: 5,
    eligible: 3,
    orphaned: 2,
    planned: 2,
    attempted: 2,
    deleted: 2,
    alreadyMissing: 0,
    failed: 0,
    deferred: 0,
    cutoff: new Date('2026-08-02T12:00:00.000Z'),
    ...overrides
  };
}

function runningRecord(overrides = {}) {
  return {
    id: runId,
    namespace: STORAGE_CLEANUP_NAMESPACES.LISTINGS,
    mode: STORAGE_CLEANUP_MODES.DELETE,
    trigger: STORAGE_CLEANUP_TRIGGERS.ADMIN,
    status: STORAGE_CLEANUP_RUN_STATUSES.RUNNING,
    actorId,
    workerId,
    heartbeatAt: startedAt,
    leaseExpiresAt: initialLeaseExpiresAt,
    minimumAgeHours: 24,
    batchSize: 100,
    cutoff: null,
    scanned: null,
    eligible: null,
    orphaned: null,
    planned: null,
    attempted: null,
    deleted: null,
    alreadyMissing: null,
    failed: null,
    deferred: null,
    failureCode: null,
    startedAt,
    completedAt: null,
    actor: null,
    ...overrides
  };
}

function completedRecord(result = cleanupResult(), overrides = {}) {
  return runningRecord({
    status: result.failed > 0 ? STORAGE_CLEANUP_RUN_STATUSES.PARTIAL : STORAGE_CLEANUP_RUN_STATUSES.SUCCEEDED,
    completedAt,
    leaseExpiresAt: null,
    ...result,
    ...overrides
  });
}

function executeOptions(overrides = {}) {
  return {
    namespace: STORAGE_CLEANUP_NAMESPACES.LISTINGS,
    mode: STORAGE_CLEANUP_MODES.DELETE,
    trigger: STORAGE_CLEANUP_TRIGGERS.ADMIN,
    actorId,
    minimumAgeHours: 24,
    batchSize: 100,
    now: startedAt,
    cleanup: jest.fn().mockResolvedValue(cleanupResult()),
    clock: () => completedAt,
    workerId,
    leaseDurationMs,
    heartbeatIntervalMs,
    ...overrides
  };
}

function isRecoveryUpdate(call) {
  return (
    call.data?.failureCode === storageCleanupRunService.LEASE_EXPIRED_FAILURE_CODE &&
    !Object.hasOwn(call.data, 'leaseExpiresAt')
  );
}

describe('Storage cleanup run service', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    prisma.storageCleanupRun.create.mockResolvedValue(runningRecord());
    prisma.storageCleanupRun.findUnique.mockResolvedValue(completedRecord());
    prisma.storageCleanupRun.updateMany.mockImplementation((call) =>
      Promise.resolve({ count: isRecoveryUpdate(call) ? 0 : 1 })
    );
  });

  it('persists a leased dry run and completes it without reporting file deletion attempts', async () => {
    const resultData = cleanupResult({ attempted: 0, deleted: 0 });
    const options = executeOptions({
      mode: STORAGE_CLEANUP_MODES.DRY_RUN,
      cleanup: jest.fn().mockResolvedValue(resultData)
    });
    prisma.storageCleanupRun.findUnique.mockResolvedValue(completedRecord(resultData));

    const result = await storageCleanupRunService.executeRun(options);

    expect(prisma.storageCleanupRun.create).toHaveBeenCalledWith({
      data: {
        namespace: STORAGE_CLEANUP_NAMESPACES.LISTINGS,
        mode: STORAGE_CLEANUP_MODES.DRY_RUN,
        trigger: STORAGE_CLEANUP_TRIGGERS.ADMIN,
        actorId,
        workerId,
        heartbeatAt: startedAt,
        leaseExpiresAt: initialLeaseExpiresAt,
        minimumAgeHours: 24,
        batchSize: 100,
        startedAt
      }
    });
    expect(options.cleanup).toHaveBeenCalledWith({
      dryRun: true,
      assertLease: expect.any(Function)
    });
    expect(prisma.storageCleanupRun.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: runId,
          workerId,
          status: STORAGE_CLEANUP_RUN_STATUSES.RUNNING,
          leaseExpiresAt: { gt: completedAt }
        },
        data: expect.objectContaining({
          status: STORAGE_CLEANUP_RUN_STATUSES.SUCCEEDED,
          attempted: 0,
          deleted: 0,
          planned: 2,
          completedAt,
          leaseExpiresAt: null
        })
      })
    );
    expect(result).toMatchObject({
      id: runId,
      status: STORAGE_CLEANUP_RUN_STATUSES.SUCCEEDED,
      lease: null,
      result: {
        planned: 2,
        attempted: 0,
        deleted: 0
      }
    });
    expect(JSON.stringify(result)).not.toContain(workerId);
  });

  it('marks a completed run as partial when one or more object deletions fail', async () => {
    const resultData = cleanupResult({ deleted: 1, failed: 1 });
    const options = executeOptions({
      namespace: STORAGE_CLEANUP_NAMESPACES.VERIFICATIONS,
      cleanup: jest.fn().mockResolvedValue(resultData)
    });
    prisma.storageCleanupRun.create.mockResolvedValue(
      runningRecord({ namespace: STORAGE_CLEANUP_NAMESPACES.VERIFICATIONS })
    );
    prisma.storageCleanupRun.findUnique.mockResolvedValue(
      completedRecord(resultData, { namespace: STORAGE_CLEANUP_NAMESPACES.VERIFICATIONS })
    );

    const result = await storageCleanupRunService.executeRun(options);

    expect(result.status).toBe(STORAGE_CLEANUP_RUN_STATUSES.PARTIAL);
    expect(result.result).toMatchObject({ deleted: 1, failed: 1 });
  });

  it('persists a sanitized failure code and rethrows the cleanup error', async () => {
    const error = Object.assign(new Error('private storage path failed'), {
      code: 'STORAGE_IO_ERROR'
    });
    const options = executeOptions({
      cleanup: jest.fn().mockRejectedValue(error)
    });
    prisma.storageCleanupRun.findUnique.mockResolvedValue(
      runningRecord({
        status: STORAGE_CLEANUP_RUN_STATUSES.FAILED,
        completedAt,
        leaseExpiresAt: null,
        failureCode: 'STORAGE_IO_ERROR'
      })
    );

    await expect(storageCleanupRunService.executeRun(options)).rejects.toBe(error);

    expect(prisma.storageCleanupRun.updateMany).toHaveBeenCalledWith({
      where: {
        id: runId,
        workerId,
        status: STORAGE_CLEANUP_RUN_STATUSES.RUNNING
      },
      data: {
        status: STORAGE_CLEANUP_RUN_STATUSES.FAILED,
        completedAt,
        failureCode: 'STORAGE_IO_ERROR',
        leaseExpiresAt: null
      }
    });
    expect(JSON.stringify(prisma.storageCleanupRun.updateMany.mock.calls)).not.toContain(
      'private storage path failed'
    );
  });

  it('rejects a concurrent cleanup in the same process', async () => {
    let releaseCleanup;
    const pendingCleanup = new Promise((resolve) => {
      releaseCleanup = resolve;
    });
    const firstRun = storageCleanupRunService.executeRun(
      executeOptions({
        cleanup: jest.fn(() => pendingCleanup)
      })
    );
    await new Promise(setImmediate);

    await expect(storageCleanupRunService.executeRun(executeOptions())).rejects.toMatchObject({
      statusCode: 409,
      message: 'Storage cleanup for listings is already running'
    });

    releaseCleanup(cleanupResult());
    await firstRun;
  });

  it('maps the PostgreSQL running-namespace uniqueness conflict to HTTP 409', async () => {
    prisma.storageCleanupRun.create.mockRejectedValue({ code: 'P2002' });

    await expect(storageCleanupRunService.executeRun(executeOptions())).rejects.toMatchObject({
      statusCode: 409,
      message: 'Storage cleanup for listings is already running'
    });
  });

  it('recovers expired running jobs before a new worker claims the namespace', async () => {
    prisma.storageCleanupRun.updateMany.mockResolvedValue({ count: 2 });

    const result = await storageCleanupRunService.recoverExpiredRuns({
      now: completedAt,
      namespace: STORAGE_CLEANUP_NAMESPACES.LISTINGS
    });

    expect(prisma.storageCleanupRun.updateMany).toHaveBeenCalledWith({
      where: {
        status: STORAGE_CLEANUP_RUN_STATUSES.RUNNING,
        leaseExpiresAt: { lte: completedAt },
        namespace: STORAGE_CLEANUP_NAMESPACES.LISTINGS
      },
      data: {
        status: STORAGE_CLEANUP_RUN_STATUSES.FAILED,
        completedAt,
        failureCode: storageCleanupRunService.LEASE_EXPIRED_FAILURE_CODE
      }
    });
    expect(result).toEqual({ recovered: 2, completedAt });
  });

  it('renews only an active lease that is still owned by the same worker', async () => {
    prisma.storageCleanupRun.updateMany.mockResolvedValueOnce({ count: 1 });

    const renewed = await storageCleanupRunService.renewLease({
      runId,
      workerId,
      now: completedAt,
      leaseDurationMs
    });

    expect(prisma.storageCleanupRun.updateMany).toHaveBeenCalledWith({
      where: {
        id: runId,
        workerId,
        status: STORAGE_CLEANUP_RUN_STATUSES.RUNNING,
        leaseExpiresAt: { gt: completedAt }
      },
      data: {
        heartbeatAt: completedAt,
        leaseExpiresAt: new Date('2026-08-03T12:01:01.000Z')
      }
    });
    expect(renewed.renewed).toBe(true);

    prisma.storageCleanupRun.updateMany.mockResolvedValueOnce({ count: 0 });
    const lost = await storageCleanupRunService.renewLease({
      runId,
      workerId,
      now: completedAt,
      leaseDurationMs
    });
    expect(lost.renewed).toBe(false);
  });

  it('prevents an old worker from completing a run after ownership was recovered', async () => {
    prisma.storageCleanupRun.updateMany
      .mockResolvedValueOnce({ count: 0 })
      .mockResolvedValueOnce({ count: 0 })
      .mockResolvedValueOnce({ count: 0 });
    prisma.storageCleanupRun.findUnique.mockResolvedValue(
      runningRecord({
        status: STORAGE_CLEANUP_RUN_STATUSES.FAILED,
        completedAt,
        failureCode: storageCleanupRunService.LEASE_EXPIRED_FAILURE_CODE
      })
    );

    await expect(storageCleanupRunService.executeRun(executeOptions())).rejects.toMatchObject({
      statusCode: 409,
      code: storageCleanupRunService.LEASE_LOST_FAILURE_CODE
    });

    const successAttempt = prisma.storageCleanupRun.updateMany.mock.calls.find(
      ([call]) => call.data?.status === STORAGE_CLEANUP_RUN_STATUSES.SUCCEEDED
    );
    expect(successAttempt[0].where).toMatchObject({
      id: runId,
      workerId,
      status: STORAGE_CLEANUP_RUN_STATUSES.RUNNING,
      leaseExpiresAt: { gt: completedAt }
    });
  });

  it('lists persisted runs using operational filters and pagination', async () => {
    const completedRun = completedRecord();
    prisma.storageCleanupRun.count.mockReturnValue({ operation: 'count' });
    prisma.storageCleanupRun.findMany.mockReturnValue({ operation: 'findMany' });
    prisma.$transaction.mockResolvedValue([1, [completedRun]]);

    const result = await storageCleanupRunService.listRuns({
      namespace: STORAGE_CLEANUP_NAMESPACES.LISTINGS,
      status: STORAGE_CLEANUP_RUN_STATUSES.SUCCEEDED,
      page: 2,
      limit: 5
    });

    const where = {
      namespace: STORAGE_CLEANUP_NAMESPACES.LISTINGS,
      status: STORAGE_CLEANUP_RUN_STATUSES.SUCCEEDED
    };
    expect(prisma.storageCleanupRun.count).toHaveBeenCalledWith({ where });
    expect(prisma.storageCleanupRun.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where,
        skip: 5,
        take: 5
      })
    );
    expect(result).toMatchObject({
      items: [{ id: runId, status: STORAGE_CLEANUP_RUN_STATUSES.SUCCEEDED }],
      meta: { page: 2, limit: 5, total: 1, totalPages: 1 }
    });
  });

  it('retrieves the newest persisted run for every requested namespace', async () => {
    prisma.storageCleanupRun.findFirst.mockImplementation(({ where }) =>
      Promise.resolve(runningRecord({ namespace: where.namespace }))
    );

    const result = await storageCleanupRunService.getLatestByNamespaces([
      STORAGE_CLEANUP_NAMESPACES.LISTINGS,
      STORAGE_CLEANUP_NAMESPACES.VERIFICATIONS
    ]);

    expect(result.LISTINGS.namespace).toBe(STORAGE_CLEANUP_NAMESPACES.LISTINGS);
    expect(result.VERIFICATIONS.namespace).toBe(STORAGE_CLEANUP_NAMESPACES.VERIFICATIONS);
    expect(prisma.storageCleanupRun.findFirst).toHaveBeenCalledTimes(2);
  });
});
