jest.mock('../../../config/prisma', () => ({
  $transaction: jest.fn(),
  asset: {
    findUnique: jest.fn()
  },
  assetAvailability: {
    count: jest.fn(),
    create: jest.fn(),
    findFirst: jest.fn(),
    findMany: jest.fn(),
    findUnique: jest.fn(),
    update: jest.fn()
  }
}));

const prisma = require('../../../config/prisma');
const { ASSET_STATUSES, ASSET_TYPES, AVAILABILITY_STATUSES } = require('../../../constants/assets');
const ROLES = require('../../../constants/roles');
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

describe('Availability service', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    prisma.$transaction.mockImplementation(async (operations) => Promise.all(operations));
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

  it('rejects overlapping availability schedules', async () => {
    prisma.asset.findUnique.mockResolvedValue(createAsset());
    prisma.assetAvailability.findFirst.mockResolvedValue(createAvailability());

    await expect(
      availabilityService.create(assetId, vendorAuth, createUser(), {
        startAt: new Date('2026-07-02T02:00:00.000Z'),
        endAt: new Date('2026-07-02T04:00:00.000Z'),
        currency: 'IDR'
      })
    ).rejects.toMatchObject({
      statusCode: 409,
      message: 'Availability overlaps with an existing schedule'
    });

    expect(prisma.assetAvailability.create).not.toHaveBeenCalled();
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

    prisma.assetAvailability.findUnique.mockResolvedValue({
      ...createAvailability(),
      asset: createAsset()
    });
    prisma.assetAvailability.findFirst.mockResolvedValue(null);
    prisma.assetAvailability.update.mockResolvedValue(
      createAvailability({
        startAt: nextStartAt,
        endAt: nextEndAt
      })
    );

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
    expect(result.startAt).toEqual(nextStartAt);
  });

  it('cancels availability for asset owners', async () => {
    prisma.assetAvailability.findUnique.mockResolvedValue({
      ...createAvailability(),
      asset: createAsset()
    });
    prisma.assetAvailability.update.mockResolvedValue(
      createAvailability({
        status: AVAILABILITY_STATUSES.CANCELLED
      })
    );

    const result = await availabilityService.cancel(assetId, availabilityId, vendorAuth);

    expect(prisma.assetAvailability.update).toHaveBeenCalledWith({
      where: {
        id: availabilityId
      },
      data: {
        status: AVAILABILITY_STATUSES.CANCELLED
      }
    });
    expect(result.status).toBe(AVAILABILITY_STATUSES.CANCELLED);
  });
});
