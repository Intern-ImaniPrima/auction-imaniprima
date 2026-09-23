const crypto = require('crypto');

const prisma = require('../src/config/prisma');
const {
  STORAGE_CLEANUP_MODES,
  STORAGE_CLEANUP_NAMESPACES,
  STORAGE_CLEANUP_RUN_STATUSES,
  STORAGE_CLEANUP_TRIGGERS
} = require('../src/constants/storage-cleanup');
const storageCleanupRunService = require('../src/modules/storage-cleanup/storage-cleanup-run.service');

const workerPrefix = `integration-storage-lease-${crypto.randomUUID()}`;

function runningRunData(namespace, workerId, { now, leaseExpiresAt }) {
  return {
    namespace,
    mode: STORAGE_CLEANUP_MODES.DELETE,
    trigger: STORAGE_CLEANUP_TRIGGERS.SCHEDULED,
    status: STORAGE_CLEANUP_RUN_STATUSES.RUNNING,
    actorId: null,
    workerId,
    heartbeatAt: now,
    leaseExpiresAt,
    minimumAgeHours: 24,
    batchSize: 10,
    startedAt: now
  };
}

async function cleanupFixture() {
  await prisma.storageCleanupRun.deleteMany({
    where: {
      workerId: {
        startsWith: workerPrefix
      }
    }
  });
}

describe('PostgreSQL storage cleanup lease coordination', () => {
  beforeEach(cleanupFixture);
  afterEach(cleanupFixture);

  afterAll(async () => {
    await cleanupFixture();
    await prisma.$disconnect();
  });

  it('allows only one RUNNING cleanup per namespace', async () => {
    const now = new Date('2026-08-03T12:00:00.000Z');
    const leaseExpiresAt = new Date('2026-08-03T12:01:00.000Z');

    await prisma.storageCleanupRun.create({
      data: runningRunData(STORAGE_CLEANUP_NAMESPACES.LISTINGS, `${workerPrefix}-a`, {
        now,
        leaseExpiresAt
      })
    });

    await expect(
      prisma.storageCleanupRun.create({
        data: runningRunData(STORAGE_CLEANUP_NAMESPACES.LISTINGS, `${workerPrefix}-b`, {
          now,
          leaseExpiresAt
        })
      })
    ).rejects.toMatchObject({ code: 'P2002' });
  });

  it('recovers an expired run and allows a replacement worker to claim the namespace', async () => {
    const startedAt = new Date('2026-08-03T11:00:00.000Z');
    const expiredAt = new Date('2026-08-03T11:01:00.000Z');
    const recoveryAt = new Date('2026-08-03T12:00:00.000Z');
    const staleRun = await prisma.storageCleanupRun.create({
      data: runningRunData(STORAGE_CLEANUP_NAMESPACES.VERIFICATIONS, `${workerPrefix}-stale`, {
        now: startedAt,
        leaseExpiresAt: expiredAt
      })
    });

    const recovery = await storageCleanupRunService.recoverExpiredRuns({
      now: recoveryAt,
      namespace: STORAGE_CLEANUP_NAMESPACES.VERIFICATIONS
    });
    const recoveredRun = await prisma.storageCleanupRun.findUnique({
      where: { id: staleRun.id }
    });

    expect(recovery.recovered).toBe(1);
    expect(recoveredRun).toMatchObject({
      status: STORAGE_CLEANUP_RUN_STATUSES.FAILED,
      completedAt: recoveryAt,
      failureCode: storageCleanupRunService.LEASE_EXPIRED_FAILURE_CODE
    });

    const replacement = await prisma.storageCleanupRun.create({
      data: runningRunData(STORAGE_CLEANUP_NAMESPACES.VERIFICATIONS, `${workerPrefix}-replacement`, {
        now: recoveryAt,
        leaseExpiresAt: new Date('2026-08-03T12:01:00.000Z')
      })
    });

    expect(replacement.status).toBe(STORAGE_CLEANUP_RUN_STATUSES.RUNNING);
  });
});
