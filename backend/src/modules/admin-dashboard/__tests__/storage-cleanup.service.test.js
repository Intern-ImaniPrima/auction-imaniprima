jest.mock('../../assets/listing-media-cleanup.service', () => ({
  executeListingMediaCleanup: jest.fn()
}));

jest.mock('../../idempotency/idempotency.service', () => ({
  claim: jest.fn(),
  complete: jest.fn(),
  releaseClaim: jest.fn()
}));

jest.mock('../../fulfillment-evidence/fulfillment-evidence-cleanup.service', () => ({
  executeFulfillmentEvidenceCleanup: jest.fn()
}));

jest.mock('../../storage-cleanup/storage-cleanup-run.service', () => ({
  listRuns: jest.fn()
}));

jest.mock('../../verifications/verification-document-cleanup.service', () => ({
  executeVerificationDocumentCleanup: jest.fn()
}));

const { IDEMPOTENCY_OPERATIONS } = require('../../../constants/idempotency');
const {
  STORAGE_CLEANUP_MODES,
  STORAGE_CLEANUP_NAMESPACES,
  STORAGE_CLEANUP_TRIGGERS
} = require('../../../constants/storage-cleanup');
const { executeListingMediaCleanup } = require('../../assets/listing-media-cleanup.service');
const {
  executeFulfillmentEvidenceCleanup
} = require('../../fulfillment-evidence/fulfillment-evidence-cleanup.service');
const idempotencyService = require('../../idempotency/idempotency.service');
const storageCleanupRunService = require('../../storage-cleanup/storage-cleanup-run.service');
const {
  executeVerificationDocumentCleanup
} = require('../../verifications/verification-document-cleanup.service');
const storageCleanupService = require('../storage-cleanup.service');

const auth = {
  userId: '11111111-1111-4111-8111-111111111111',
  roles: ['ADMIN']
};
const idempotencyKey = '22222222-2222-4222-8222-222222222222';

function cleanupRun(overrides = {}) {
  return {
    id: '33333333-3333-4333-8333-333333333333',
    namespace: STORAGE_CLEANUP_NAMESPACES.LISTINGS,
    mode: STORAGE_CLEANUP_MODES.DRY_RUN,
    trigger: STORAGE_CLEANUP_TRIGGERS.ADMIN,
    status: 'SUCCEEDED',
    actorId: auth.userId,
    minimumAgeHours: 48,
    batchSize: 25,
    startedAt: new Date('2026-08-03T12:00:00.000Z'),
    completedAt: new Date('2026-08-03T12:00:01.000Z'),
    failureCode: null,
    result: {
      scanned: 3,
      orphaned: 1,
      planned: 1,
      attempted: 0,
      deleted: 0
    },
    ...overrides
  };
}

describe('Admin storage cleanup service', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    executeListingMediaCleanup.mockResolvedValue(cleanupRun());
    executeVerificationDocumentCleanup.mockResolvedValue(
      cleanupRun({ namespace: STORAGE_CLEANUP_NAMESPACES.VERIFICATIONS })
    );
    executeFulfillmentEvidenceCleanup.mockResolvedValue(
      cleanupRun({ namespace: STORAGE_CLEANUP_NAMESPACES.FULFILLMENT_EVIDENCE })
    );
    idempotencyService.claim.mockResolvedValue({
      recordId: '44444444-4444-4444-8444-444444444444',
      replayed: false
    });
    idempotencyService.complete.mockResolvedValue(undefined);
    idempotencyService.releaseClaim.mockResolvedValue({ count: 1 });
  });

  it('executes a non-destructive listing cleanup preview with explicit safety limits', async () => {
    const result = await storageCleanupService.dryRun(auth, {
      namespace: STORAGE_CLEANUP_NAMESPACES.LISTINGS,
      minimumAgeHours: 48,
      batchSize: 25
    });

    expect(executeListingMediaCleanup).toHaveBeenCalledWith({
      mode: STORAGE_CLEANUP_MODES.DRY_RUN,
      trigger: STORAGE_CLEANUP_TRIGGERS.ADMIN,
      actorId: auth.userId,
      minAgeHours: 48,
      batchSize: 25
    });
    expect(result.id).toBe('33333333-3333-4333-8333-333333333333');
    expect(idempotencyService.claim).not.toHaveBeenCalled();
  });

  it('claims idempotency before executing a destructive verification cleanup', async () => {
    const payload = {
      namespace: STORAGE_CLEANUP_NAMESPACES.VERIFICATIONS,
      minimumAgeHours: 72,
      batchSize: 10
    };

    const result = await storageCleanupService.cleanup(auth, payload, idempotencyKey);

    expect(idempotencyService.claim).toHaveBeenCalledWith({
      userId: auth.userId,
      operation: IDEMPOTENCY_OPERATIONS.STORAGE_CLEANUP,
      key: idempotencyKey,
      payload
    });
    expect(executeVerificationDocumentCleanup).toHaveBeenCalledWith({
      mode: STORAGE_CLEANUP_MODES.DELETE,
      trigger: STORAGE_CLEANUP_TRIGGERS.ADMIN,
      actorId: auth.userId,
      minAgeHours: 72,
      batchSize: 10
    });
    expect(idempotencyService.complete).toHaveBeenCalledWith(
      '44444444-4444-4444-8444-444444444444',
      expect.objectContaining({ namespace: STORAGE_CLEANUP_NAMESPACES.VERIFICATIONS })
    );
    expect(result).toMatchObject({
      replayed: false,
      data: {
        namespace: STORAGE_CLEANUP_NAMESPACES.VERIFICATIONS
      }
    });
  });

  it('previews fulfillment evidence cleanup with its retention configuration', async () => {
    await storageCleanupService.dryRun(auth, {
      namespace: STORAGE_CLEANUP_NAMESPACES.FULFILLMENT_EVIDENCE,
      minimumAgeHours: 48,
      batchSize: 15
    });

    expect(executeFulfillmentEvidenceCleanup).toHaveBeenCalledWith({
      mode: STORAGE_CLEANUP_MODES.DRY_RUN,
      trigger: STORAGE_CLEANUP_TRIGGERS.ADMIN,
      actorId: auth.userId,
      minAgeHours: 48,
      batchSize: 15
    });
  });

  it('releases a failed cleanup claim so the same request can retry', async () => {
    const error = Object.assign(new Error('Storage cleanup is already running'), { statusCode: 409 });
    executeListingMediaCleanup.mockRejectedValueOnce(error);
    const payload = { namespace: STORAGE_CLEANUP_NAMESPACES.LISTINGS };
    await expect(storageCleanupService.cleanup(auth, payload, idempotencyKey)).rejects.toBe(error);
    expect(idempotencyService.releaseClaim).toHaveBeenCalledWith('44444444-4444-4444-8444-444444444444');
    expect(idempotencyService.complete).not.toHaveBeenCalled();
    await expect(storageCleanupService.cleanup(auth, payload, idempotencyKey)).resolves.toMatchObject({
      replayed: false
    });
    expect(executeListingMediaCleanup).toHaveBeenCalledTimes(2);
  });

  it('retains the claim if cleanup succeeded but saving its response failed', async () => {
    const error = new Error('Response persistence unavailable');
    idempotencyService.complete.mockRejectedValueOnce(error);
    await expect(
      storageCleanupService.cleanup(auth, { namespace: STORAGE_CLEANUP_NAMESPACES.LISTINGS }, idempotencyKey)
    ).rejects.toBe(error);
    expect(idempotencyService.releaseClaim).not.toHaveBeenCalled();
  });

  it('returns a completed idempotency replay without running storage cleanup again', async () => {
    const replayedRun = cleanupRun({ mode: STORAGE_CLEANUP_MODES.DELETE });
    idempotencyService.claim.mockResolvedValue({
      data: replayedRun,
      replayed: true
    });

    const result = await storageCleanupService.cleanup(
      auth,
      { namespace: STORAGE_CLEANUP_NAMESPACES.LISTINGS },
      idempotencyKey
    );

    expect(result).toEqual({ data: replayedRun, replayed: true });
    expect(executeListingMediaCleanup).not.toHaveBeenCalled();
    expect(idempotencyService.complete).not.toHaveBeenCalled();
  });

  it('rejects unsafe manual cleanup boundaries even outside route validation', () => {
    expect(() =>
      storageCleanupService.resolveOptions({
        namespace: STORAGE_CLEANUP_NAMESPACES.LISTINGS,
        minimumAgeHours: 23,
        batchSize: 1
      })
    ).toThrow('Manual cleanup minimum age is outside the allowed range');
    expect(() =>
      storageCleanupService.resolveOptions({
        namespace: STORAGE_CLEANUP_NAMESPACES.LISTINGS,
        minimumAgeHours: 24,
        batchSize: 501
      })
    ).toThrow('Manual cleanup batch size is outside the allowed range');
  });

  it('delegates cleanup history filters to the persistent run service', async () => {
    const query = {
      namespace: STORAGE_CLEANUP_NAMESPACES.LISTINGS,
      status: 'SUCCEEDED',
      page: 1,
      limit: 20
    };
    storageCleanupRunService.listRuns.mockResolvedValue({ items: [], meta: { total: 0 } });

    const result = await storageCleanupService.listRuns(query);

    expect(storageCleanupRunService.listRuns).toHaveBeenCalledWith(query);
    expect(result.items).toEqual([]);
  });
});
