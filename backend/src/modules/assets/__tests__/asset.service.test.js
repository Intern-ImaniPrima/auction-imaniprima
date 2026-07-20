jest.mock('../../../config/prisma', () => ({
  $transaction: jest.fn(),
  asset: {
    count: jest.fn(),
    create: jest.fn(),
    findMany: jest.fn(),
    findUnique: jest.fn(),
    update: jest.fn()
  }
}));

const prisma = require('../../../config/prisma');
const { ASSET_STATUSES, ASSET_TYPES } = require('../../../constants/assets');
const ROLES = require('../../../constants/roles');
const assetService = require('../asset.service');

const ownerId = '11111111-1111-4111-8111-111111111111';
const assetId = '22222222-2222-4222-8222-222222222222';

const vendorAuth = {
  userId: ownerId,
  roles: [ROLES.VENDOR]
};

const buyerAuth = {
  userId: '33333333-3333-4333-8333-333333333333',
  roles: [ROLES.BUYER]
};

const adminAuth = {
  userId: '44444444-4444-4444-8444-444444444444',
  roles: [ROLES.ADMIN]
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
    description: 'Fleet for secure document delivery',
    assetType: ASSET_TYPES.COURIER_SERVICE,
    status: ASSET_STATUSES.ACTIVE,
    baseLocation: 'Jakarta',
    serviceArea: 'Jabodetabek',
    capacityValue: 10,
    capacityUnit: 'package',
    metadata: null,
    createdAt: new Date('2026-07-01T00:00:00.000Z'),
    updatedAt: new Date('2026-07-01T00:00:00.000Z'),
    owner: null,
    ...overrides
  };
}

describe('Asset service', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    prisma.$transaction.mockImplementation(async (operations) => Promise.all(operations));
  });

  it('creates asset for verified vendors', async () => {
    prisma.asset.create.mockResolvedValue(createAsset());

    const result = await assetService.create(vendorAuth, createUser(), {
      name: 'Document Courier Fleet',
      description: 'Fleet for secure document delivery',
      assetType: ASSET_TYPES.COURIER_SERVICE,
      baseLocation: 'Jakarta',
      serviceArea: 'Jabodetabek',
      capacityValue: 10,
      capacityUnit: 'package'
    });

    expect(prisma.asset.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          ownerId,
          name: 'Document Courier Fleet',
          assetType: ASSET_TYPES.COURIER_SERVICE
        })
      })
    );
    expect(result.id).toBe(assetId);
    expect(result.capacityValue).toBe(10);
  });

  it('rejects asset creation for unverified vendors', async () => {
    await expect(
      assetService.create(vendorAuth, createUser({ verificationStatus: 'PENDING' }), {
        name: 'Document Courier Fleet',
        assetType: ASSET_TYPES.COURIER_SERVICE,
        baseLocation: 'Jakarta'
      })
    ).rejects.toMatchObject({
      statusCode: 403,
      message: 'Vendor account must be verified before managing assets'
    });

    expect(prisma.asset.create).not.toHaveBeenCalled();
  });

  it('forces non-admin asset listing to active assets only', async () => {
    prisma.asset.count.mockResolvedValue(1);
    prisma.asset.findMany.mockResolvedValue([createAsset()]);

    const result = await assetService.list(
      {
        status: ASSET_STATUSES.ARCHIVED,
        page: 1,
        limit: 20
      },
      buyerAuth
    );

    expect(prisma.asset.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          status: ASSET_STATUSES.ACTIVE
        }
      })
    );
    expect(result.items).toHaveLength(1);
  });

  it('allows admins to filter assets by status', async () => {
    prisma.asset.count.mockResolvedValue(1);
    prisma.asset.findMany.mockResolvedValue([
      createAsset({
        status: ASSET_STATUSES.ARCHIVED
      })
    ]);

    await assetService.list(
      {
        status: ASSET_STATUSES.ARCHIVED,
        page: 1,
        limit: 20
      },
      adminAuth
    );

    expect(prisma.asset.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          status: ASSET_STATUSES.ARCHIVED
        }
      })
    );
  });

  it('blocks non-owner users from viewing inactive assets', async () => {
    prisma.asset.findUnique.mockResolvedValue(
      createAsset({
        status: ASSET_STATUSES.INACTIVE
      })
    );

    await expect(assetService.getById(assetId, buyerAuth)).rejects.toMatchObject({
      statusCode: 403,
      message: 'Asset access is not allowed'
    });
  });

  it('updates asset for its owner', async () => {
    prisma.asset.findUnique.mockResolvedValue(createAsset());
    prisma.asset.update.mockResolvedValue(
      createAsset({
        name: 'Updated Asset'
      })
    );

    const result = await assetService.update(assetId, vendorAuth, createUser(), {
      name: 'Updated Asset'
    });

    expect(prisma.asset.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: assetId
        },
        data: {
          name: 'Updated Asset'
        }
      })
    );
    expect(result.name).toBe('Updated Asset');
  });
});
