jest.mock('../../../config/prisma', () => ({
  inventoryMaintenance: { findMany: jest.fn().mockResolvedValue([]) },
  $transaction: jest.fn(),
  $queryRaw: jest.fn(),
  asset: {
    findUnique: jest.fn()
  },
  assetAvailability: {
    count: jest.fn(),
    create: jest.fn(),
    findFirst: jest.fn(),
    findMany: jest.fn(),
    findUnique: jest.fn(),
    update: jest.fn(),
    updateMany: jest.fn()
  }
}));

jest.mock('../../marketplace-config/marketplace-config.service', () => ({
  ensureConfig: jest.fn()
}));

jest.mock('../../audit-logs/audit-log.service', () => ({ create: jest.fn() }));

const prisma = require('../../../config/prisma');
const { ASSET_STATUSES, ASSET_TYPES, AVAILABILITY_STATUSES } = require('../../../constants/assets');
const ROLES = require('../../../constants/roles');
const marketplaceConfigService = require('../../marketplace-config/marketplace-config.service');
const availabilityService = require('../availability.service');

const ownerId = '11111111-1111-4111-8111-111111111111';
const buyerId = '22222222-2222-4222-8222-222222222222';
const assetId = '33333333-3333-4333-8333-333333333333';
const availabilityId = '44444444-4444-4444-8444-444444444444';

const vendorAuth = {
  userId: ownerId,
  roles: [ROLES.VENDOR]
};

const buyerAuth = {
  userId: buyerId,
  roles: [ROLES.BUYER]
};

function createUser(overrides = {}) {
  return {
    id: ownerId,
    roles: [ROLES.VENDOR],
    verificationStatus: 'VERIFIED',
    ...overrides
  };
}

function createAsset(overrides = {}) {
  return {
    id: assetId,
    ownerId,
    name: 'Document Courier Fleet',
    assetType: ASSET_TYPES.COURIER_SERVICE,
    status: ASSET_STATUSES.ACTIVE,
    baseLocation: 'Jakarta',
    createdAt: new Date('2026-07-01T00:00:00.000Z'),
    updatedAt: new Date('2026-07-01T00:00:00.000Z'),
    ...overrides
  };
}

function createAvailability(overrides = {}) {
  return {
    id: availabilityId,
    assetId,
    status: AVAILABILITY_STATUSES.AVAILABLE,
    startAt: new Date('2026-07-02T01:00:00.000Z'),
    endAt: new Date('2026-07-02T03:00:00.000Z'),
    priceAmount: 100000,
    currency: 'IDR',
    notes: null,
    createdAt: new Date('2026-07-01T00:00:00.000Z'),
    updatedAt: new Date('2026-07-01T00:00:00.000Z'),
    ...overrides
  };
}

function createOverlapConstraintError() {
  return new Error(
    'PostgresError { code: "23P01", constraint: "asset_availabilities_no_active_schedule_overlap" }'
  );
}

function createDeadlockError() {
  return new Error('PostgresError { code: "40P01", message: "deadlock detected" }');
}

describe('Availability service', () => {
  it('publishes calendar states without private notes or reservation participants', async () => {
    prisma.asset.findUnique.mockResolvedValue(createAsset());
    prisma.assetAvailability.count.mockResolvedValue(1);
    prisma.assetAvailability.findMany.mockResolvedValue([
      createAvailability({
        status: 'RESERVED',
        notes: 'Private handover instructions',
        rentalOrders: [{ buyerId }]
      })
    ]);
    prisma.$transaction.mockImplementation(async (queries) => Promise.all(queries));
    const result = await availabilityService.list(assetId, buyerAuth, { view: 'calendar', limit: 100 });
    expect(result.items[0]).toMatchObject({ status: 'RESERVED', priceAmount: null });
    expect(result.items[0]).not.toHaveProperty('notes');
    expect(result.items[0]).not.toHaveProperty('rentalOrders');
  });
  beforeEach(() => {
    jest.clearAllMocks();
    prisma.asset.findUnique.mockResolvedValue(createAsset());
    prisma.$queryRaw.mockResolvedValue([{ id: assetId, ownerId, status: ASSET_STATUSES.ACTIVE }]);
    prisma.assetAvailability.findMany.mockResolvedValue([]);
    marketplaceConfigService.ensureConfig.mockResolvedValue({
      sellerKybRequired: true,
      defaultCurrency: 'IDR'
    });
    prisma.$transaction.mockImplementation(async (operation) =>
      typeof operation === 'function' ? operation(prisma) : Promise.all(operation)
    );
  });

  it('splits published supply around maintenance and preserves the original remainder rules', async () => {
    const slot = createAvailability({
      startAt: new Date('2030-01-01T00:00:00Z'),
      endAt: new Date('2030-04-01T00:00:00Z'),
      notes: 'Supply instructions',
      operatingHours: { timeZone: 'Asia/Jakarta', daysOfWeek: [1, 2], opensAt: '09:00', closesAt: '17:00' }
    });
    const startAt = new Date('2030-02-01T03:00:00Z');
    const endAt = new Date('2030-02-01T04:00:00Z');
    prisma.asset.findUnique.mockResolvedValue(createAsset());
    prisma.assetAvailability.findMany.mockResolvedValue([slot]);
    prisma.assetAvailability.updateMany.mockResolvedValue({ count: 1 });
    prisma.assetAvailability.create.mockResolvedValue(
      createAvailability({ status: 'BLOCKED', startAt, endAt, priceAmount: null })
    );
    const result = await availabilityService.create(assetId, vendorAuth, createUser(), {
      status: 'BLOCKED',
      startAt,
      endAt,
      notes: 'Maintenance'
    });
    expect(result.status).toBe('BLOCKED');
    expect(prisma.assetAvailability.create).toHaveBeenCalledTimes(3);
    expect(prisma.assetAvailability.create).toHaveBeenNthCalledWith(1, {
      data: expect.objectContaining({
        status: 'AVAILABLE',
        startAt: slot.startAt,
        endAt: startAt,
        priceAmount: slot.priceAmount,
        notes: slot.notes,
        operatingHours: slot.operatingHours
      })
    });
    expect(prisma.assetAvailability.create).toHaveBeenNthCalledWith(2, {
      data: expect.objectContaining({
        status: 'AVAILABLE',
        startAt: endAt,
        endAt: slot.endAt,
        operatingHours: slot.operatingHours
      })
    });
  });

  it.each(['RESERVED', 'BLOCKED'])('does not overwrite %s time when blocking maintenance', async (status) => {
    prisma.asset.findUnique.mockResolvedValue(createAsset());
    prisma.assetAvailability.findMany.mockResolvedValue([createAvailability({ status })]);
    await expect(
      availabilityService.create(assetId, vendorAuth, createUser(), {
        status: 'BLOCKED',
        startAt: new Date('2030-01-01T10:00:00Z'),
        endAt: new Date('2030-01-01T11:00:00Z')
      })
    ).rejects.toMatchObject({ statusCode: 409 });
    expect(prisma.assetAvailability.updateMany).not.toHaveBeenCalled();
    expect(prisma.assetAvailability.create).not.toHaveBeenCalled();
  });

  it('aborts a maintenance split if booking changed the supply concurrently', async () => {
    prisma.asset.findUnique.mockResolvedValue(createAsset());
    prisma.assetAvailability.findMany.mockResolvedValue([createAvailability()]);
    prisma.assetAvailability.updateMany.mockResolvedValue({ count: 0 });
    await expect(
      availabilityService.create(assetId, vendorAuth, createUser(), {
        status: 'BLOCKED',
        startAt: new Date('2030-01-01T10:00:00Z'),
        endAt: new Date('2030-01-01T11:00:00Z')
      })
    ).rejects.toMatchObject({ statusCode: 409 });
    expect(prisma.assetAvailability.create).not.toHaveBeenCalled();
  });

  it('creates availability for verified asset owners when schedule does not overlap', async () => {
    const startAt = new Date('2026-07-02T01:00:00.000Z');
    const endAt = new Date('2026-07-02T03:00:00.000Z');

    prisma.asset.findUnique.mockResolvedValue(createAsset());
    prisma.assetAvailability.findFirst.mockResolvedValue(null);
    prisma.assetAvailability.create.mockResolvedValue(createAvailability({ startAt, endAt }));

    const result = await availabilityService.create(assetId, vendorAuth, createUser(), {
      startAt,
      endAt,
      priceAmount: 100000,
      currency: 'IDR'
    });

    expect(prisma.assetAvailability.findFirst).toHaveBeenCalledWith({
      where: expect.objectContaining({
        assetId,
        startAt: {
          lt: endAt
        },
        endAt: {
          gt: startAt
        }
      })
    });
    expect(prisma.assetAvailability.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        assetId,
        status: AVAILABILITY_STATUSES.AVAILABLE,
        priceAmount: 100000,
        currency: 'IDR'
      })
    });
    expect(result.id).toBe(availabilityId);
  });

  it('inherits the listing base tariff only when an availability override is omitted', async () => {
    prisma.asset.findUnique.mockResolvedValue(
      createAsset({ metadata: { rentalPricing: { unitPriceAmount: 250000 } } })
    );
    prisma.assetAvailability.findFirst.mockResolvedValue(null);
    prisma.assetAvailability.create.mockResolvedValue(createAvailability());
    const range = { startAt: new Date('2099-07-02T01:00:00Z'), endAt: new Date('2099-07-03T01:00:00Z') };
    await availabilityService.create(assetId, vendorAuth, createUser(), range);
    expect(prisma.assetAvailability.create).toHaveBeenLastCalledWith({
      data: expect.objectContaining({ priceAmount: 250000 })
    });
    await availabilityService.create(assetId, vendorAuth, createUser(), { ...range, priceAmount: 300000 });
    expect(prisma.assetAvailability.create).toHaveBeenLastCalledWith({
      data: expect.objectContaining({ priceAmount: 300000 })
    });
  });

  it('uses the configured currency when creating availability without a currency', async () => {
    marketplaceConfigService.ensureConfig.mockResolvedValue({
      sellerKybRequired: true,
      defaultCurrency: 'USD'
    });
    prisma.asset.findUnique.mockResolvedValue(createAsset());
    prisma.assetAvailability.findFirst.mockResolvedValue(null);
    prisma.assetAvailability.create.mockResolvedValue(
      createAvailability({
        currency: 'USD'
      })
    );

    const result = await availabilityService.create(assetId, vendorAuth, createUser(), {
      startAt: new Date('2026-07-02T01:00:00.000Z'),
      endAt: new Date('2026-07-02T03:00:00.000Z'),
      priceAmount: 100000
    });

    expect(prisma.assetAvailability.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        currency: 'USD'
      })
    });
    expect(result.currency).toBe('USD');
  });

  it('allows unverified sellers to create availability when seller KYB is disabled', async () => {
    marketplaceConfigService.ensureConfig.mockResolvedValue({
      sellerKybRequired: false,
      defaultCurrency: 'IDR'
    });
    prisma.asset.findUnique.mockResolvedValue(createAsset());
    prisma.assetAvailability.findFirst.mockResolvedValue(null);
    prisma.assetAvailability.create.mockResolvedValue(createAvailability());

    const result = await availabilityService.create(
      assetId,
      vendorAuth,
      createUser({
        verificationStatus: 'UNVERIFIED'
      }),
      {
        startAt: new Date('2026-07-02T01:00:00.000Z'),
        endAt: new Date('2026-07-02T03:00:00.000Z'),
        priceAmount: 100000,
        currency: 'IDR'
      }
    );

    expect(result.id).toBe(availabilityId);
  });

  it('rejects overlapping availability schedules', async () => {
    prisma.asset.findUnique.mockResolvedValue(createAsset());
    prisma.assetAvailability.findFirst.mockResolvedValue(createAvailability());

    await expect(
      availabilityService.create(assetId, vendorAuth, createUser(), {
        startAt: new Date('2026-07-02T02:00:00.000Z'),
        endAt: new Date('2026-07-02T04:00:00.000Z'),
        priceAmount: 100000,
        currency: 'IDR'
      })
    ).rejects.toMatchObject({
      statusCode: 409,
      message: 'Availability overlaps with an existing schedule'
    });

    expect(prisma.assetAvailability.create).not.toHaveBeenCalled();
  });

  it('maps database overlap constraints during concurrent creation to conflict', async () => {
    prisma.asset.findUnique.mockResolvedValue(createAsset());
    prisma.assetAvailability.findFirst.mockResolvedValue(null);
    prisma.assetAvailability.create.mockRejectedValue(createOverlapConstraintError());

    await expect(
      availabilityService.create(assetId, vendorAuth, createUser(), {
        startAt: new Date('2026-07-02T01:00:00.000Z'),
        endAt: new Date('2026-07-02T03:00:00.000Z'),
        priceAmount: 100000,
        currency: 'IDR'
      })
    ).rejects.toMatchObject({
      statusCode: 409,
      message: 'Availability overlaps with an existing schedule'
    });
  });

  it('does not mask unrelated availability creation errors', async () => {
    const databaseError = new Error('Database connection lost');

    prisma.asset.findUnique.mockResolvedValue(createAsset());
    prisma.assetAvailability.findFirst.mockResolvedValue(null);
    prisma.assetAvailability.create.mockRejectedValue(databaseError);

    await expect(
      availabilityService.create(assetId, vendorAuth, createUser(), {
        startAt: new Date('2026-07-02T01:00:00.000Z'),
        endAt: new Date('2026-07-02T03:00:00.000Z'),
        priceAmount: 100000,
        currency: 'IDR'
      })
    ).rejects.toBe(databaseError);
  });

  it('requires a positive price for available schedules', async () => {
    prisma.asset.findUnique.mockResolvedValue(createAsset());

    await expect(
      availabilityService.create(assetId, vendorAuth, createUser(), {
        startAt: new Date('2026-07-02T01:00:00.000Z'),
        endAt: new Date('2026-07-02T03:00:00.000Z'),
        priceAmount: 0,
        currency: 'IDR'
      })
    ).rejects.toMatchObject({
      statusCode: 400,
      message: 'Available availability price must be greater than zero'
    });

    expect(prisma.assetAvailability.findFirst).not.toHaveBeenCalled();
    expect(prisma.assetAvailability.create).not.toHaveBeenCalled();
  });

  it('allows blocked schedules without a price', async () => {
    prisma.asset.findUnique.mockResolvedValue(createAsset());
    prisma.assetAvailability.findFirst.mockResolvedValue(null);
    prisma.assetAvailability.create.mockResolvedValue(
      createAvailability({ status: AVAILABILITY_STATUSES.BLOCKED, priceAmount: null })
    );

    const result = await availabilityService.create(assetId, vendorAuth, createUser(), {
      startAt: new Date('2026-07-02T01:00:00.000Z'),
      endAt: new Date('2026-07-02T03:00:00.000Z'),
      status: AVAILABILITY_STATUSES.BLOCKED,
      currency: 'IDR'
    });

    expect(result.status).toBe(AVAILABILITY_STATUSES.BLOCKED);
  });

  it('lists public availabilities as available only for non-owners', async () => {
    prisma.asset.findUnique.mockResolvedValue(createAsset());
    prisma.assetAvailability.count.mockResolvedValue(1);
    prisma.assetAvailability.findMany.mockResolvedValue([createAvailability()]);

    const result = await availabilityService.list(assetId, buyerAuth, {
      page: 1,
      limit: 20
    });

    expect(prisma.assetAvailability.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          assetId,
          status: AVAILABILITY_STATUSES.AVAILABLE
        }
      })
    );
    expect(result.items).toHaveLength(1);
  });

  it('updates availability date range after checking overlap', async () => {
    const nextStartAt = new Date('2026-07-03T01:00:00.000Z');
    const nextEndAt = new Date('2026-07-03T03:00:00.000Z');

    prisma.assetAvailability.findUnique
      .mockResolvedValueOnce({
        ...createAvailability(),
        asset: createAsset()
      })
      .mockResolvedValueOnce(
        createAvailability({
          startAt: nextStartAt,
          endAt: nextEndAt
        })
      );
    prisma.assetAvailability.findFirst.mockResolvedValue(null);
    prisma.assetAvailability.updateMany.mockResolvedValue({ count: 1 });

    const result = await availabilityService.update(assetId, availabilityId, vendorAuth, createUser(), {
      startAt: nextStartAt,
      endAt: nextEndAt
    });

    expect(prisma.assetAvailability.findFirst).toHaveBeenCalledWith({
      where: expect.objectContaining({
        assetId,
        id: {
          not: availabilityId
        },
        startAt: {
          lt: nextEndAt
        },
        endAt: {
          gt: nextStartAt
        }
      })
    });
    expect(prisma.assetAvailability.updateMany).toHaveBeenCalledWith({
      where: {
        id: availabilityId,
        status: AVAILABILITY_STATUSES.AVAILABLE,
        updatedAt: new Date('2026-07-01T00:00:00.000Z')
      },
      data: {
        startAt: nextStartAt,
        endAt: nextEndAt
      }
    });
    expect(result.startAt).toEqual(nextStartAt);
  });

  it.each(['RESERVED', 'CANCELLED'])(
    'rejects manual PATCH status %s even outside route validation',
    async (status) => {
      await expect(
        availabilityService.update(assetId, availabilityId, vendorAuth, createUser(), { status })
      ).rejects.toMatchObject({ statusCode: 400 });
      expect(prisma.assetAvailability.updateMany).not.toHaveBeenCalled();
    }
  );

  it.each([
    { status: 'CANCELLED', pooledReservation: true },
    { status: 'AVAILABLE', asset: createAsset({ status: 'ARCHIVED' }) }
  ])('does not revive historical or archived availability', async (extra) => {
    prisma.assetAvailability.findUnique.mockResolvedValue({
      ...createAvailability(),
      asset: createAsset(),
      ...extra
    });
    await expect(
      availabilityService.update(assetId, availabilityId, vendorAuth, createUser(), {
        notes: 'Updated notes'
      })
    ).rejects.toMatchObject({ statusCode: 409 });
    expect(prisma.assetAvailability.updateMany).not.toHaveBeenCalled();
  });

  it('detects archival after taking the calendar lock', async () => {
    prisma.assetAvailability.findUnique.mockResolvedValue({ ...createAvailability(), asset: createAsset() });
    prisma.assetAvailability.findFirst.mockResolvedValue(null);
    prisma.asset.findUnique.mockResolvedValue(createAsset({ status: 'ARCHIVED' }));
    await expect(
      availabilityService.update(assetId, availabilityId, vendorAuth, createUser(), {
        notes: 'Updated notes'
      })
    ).rejects.toMatchObject({ statusCode: 409 });
    expect(prisma.assetAvailability.updateMany).not.toHaveBeenCalled();
  });

  it('excludes pooled commitments from the exclusive supply overlap query', async () => {
    prisma.assetAvailability.findFirst.mockResolvedValue(null);
    prisma.assetAvailability.create.mockResolvedValue(createAvailability());
    await availabilityService.create(assetId, vendorAuth, createUser(), {
      startAt: new Date('2099-01-01T00:00:00Z'),
      endAt: new Date('2099-01-02T00:00:00Z'),
      priceAmount: 100000
    });
    expect(prisma.assetAvailability.findFirst).toHaveBeenCalledWith({
      where: expect.objectContaining({ pooledReservation: false })
    });
  });

  it('filters the lower calendar bound by end time so ongoing windows are retained', async () => {
    const startFrom = new Date('2099-01-01T10:00:00Z');
    const startTo = new Date('2099-01-02T10:00:00Z');
    prisma.assetAvailability.count.mockResolvedValue(0);
    await availabilityService.list(assetId, vendorAuth, { startFrom, startTo });
    expect(prisma.assetAvailability.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { assetId, endAt: { gt: startFrom }, startAt: { lte: startTo } }
      })
    );
  });

  it('rejects activating a schedule that has no usable price', async () => {
    prisma.assetAvailability.findUnique.mockResolvedValue({
      ...createAvailability({
        status: AVAILABILITY_STATUSES.BLOCKED,
        priceAmount: null
      }),
      asset: createAsset(),
      rentalOrders: [],
      orders: []
    });

    await expect(
      availabilityService.update(assetId, availabilityId, vendorAuth, createUser(), {
        status: AVAILABILITY_STATUSES.AVAILABLE
      })
    ).rejects.toMatchObject({
      statusCode: 400,
      message: 'Available availability price must be greater than zero'
    });

    expect(prisma.assetAvailability.updateMany).not.toHaveBeenCalled();
  });

  it('cancels availability for asset owners', async () => {
    prisma.assetAvailability.findUnique
      .mockResolvedValueOnce({
        ...createAvailability(),
        asset: createAsset()
      })
      .mockResolvedValueOnce(
        createAvailability({
          status: AVAILABILITY_STATUSES.CANCELLED
        })
      );
    prisma.assetAvailability.updateMany.mockResolvedValue({ count: 1 });

    const result = await availabilityService.cancel(assetId, availabilityId, vendorAuth);

    expect(prisma.assetAvailability.updateMany).toHaveBeenCalledWith({
      where: {
        id: availabilityId,
        status: AVAILABILITY_STATUSES.AVAILABLE,
        updatedAt: new Date('2026-07-01T00:00:00.000Z')
      },
      data: {
        status: AVAILABILITY_STATUSES.CANCELLED
      }
    });
    expect(result.status).toBe(AVAILABILITY_STATUSES.CANCELLED);
  });

  it('rejects an update when availability changes after it is read', async () => {
    prisma.assetAvailability.findUnique.mockResolvedValue({
      ...createAvailability(),
      asset: createAsset()
    });
    prisma.assetAvailability.findFirst.mockResolvedValue(null);
    prisma.assetAvailability.updateMany.mockResolvedValue({ count: 0 });

    await expect(
      availabilityService.update(assetId, availabilityId, vendorAuth, createUser(), {
        notes: 'Updated notes'
      })
    ).rejects.toMatchObject({
      statusCode: 409,
      message: 'Availability changed while being updated. Please retry'
    });
  });

  it('maps database overlap constraints during concurrent update to conflict', async () => {
    prisma.assetAvailability.findUnique.mockResolvedValue({
      ...createAvailability({
        status: AVAILABILITY_STATUSES.BLOCKED
      }),
      asset: createAsset()
    });
    prisma.assetAvailability.findFirst.mockResolvedValue(null);
    prisma.assetAvailability.updateMany.mockRejectedValue(createOverlapConstraintError());

    await expect(
      availabilityService.update(assetId, availabilityId, vendorAuth, createUser(), {
        status: AVAILABILITY_STATUSES.AVAILABLE
      })
    ).rejects.toMatchObject({
      statusCode: 409,
      message: 'Availability overlaps with an existing schedule'
    });
  });

  it('maps concurrent availability deadlocks to a retryable conflict', async () => {
    prisma.assetAvailability.findUnique.mockResolvedValue({
      ...createAvailability({
        status: AVAILABILITY_STATUSES.BLOCKED
      }),
      asset: createAsset()
    });
    prisma.assetAvailability.findFirst.mockResolvedValue(null);
    prisma.assetAvailability.updateMany.mockRejectedValue(createDeadlockError());

    await expect(
      availabilityService.update(assetId, availabilityId, vendorAuth, createUser(), {
        status: AVAILABILITY_STATUSES.AVAILABLE
      })
    ).rejects.toMatchObject({
      statusCode: 409,
      message: 'Availability is being processed by another request. Please retry'
    });
  });

  it('rejects cancellation when availability changes after it is read', async () => {
    prisma.assetAvailability.findUnique.mockResolvedValue({
      ...createAvailability(),
      asset: createAsset()
    });
    prisma.assetAvailability.updateMany.mockResolvedValue({ count: 0 });

    await expect(availabilityService.cancel(assetId, availabilityId, vendorAuth)).rejects.toMatchObject({
      statusCode: 409,
      message: 'Availability changed while being cancelled. Please retry'
    });
  });
});
