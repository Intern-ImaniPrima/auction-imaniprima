jest.mock('../../../config/prisma', () => ({
  $queryRaw: jest.fn(),
  $transaction: jest.fn(),
  asset: {
    count: jest.fn(),
    create: jest.fn(),
    findMany: jest.fn(),
    findUnique: jest.fn(),
    update: jest.fn(),
    updateMany: jest.fn()
  },
  category: {
    findUnique: jest.fn()
  },
  categoryAttribute: {
    findMany: jest.fn()
  },
  listingAttributeValue: {
    create: jest.fn(),
    deleteMany: jest.fn(),
    findMany: jest.fn(),
    upsert: jest.fn()
  },
  order: {
    count: jest.fn()
  },
  auction: {
    count: jest.fn()
  },
  rentalOrder: {
    count: jest.fn()
  },
  trackingUnit: {
    count: jest.fn()
  },
  inventoryPool: {
    findUnique: jest.fn()
  }
}));

jest.mock('../../marketplace-config/marketplace-config.service', () => ({
  ensureConfig: jest.fn()
}));

jest.mock('../../notifications/notification.service', () => ({
  createForUser: jest.fn()
}));

const prisma = require('../../../config/prisma');
const { ASSET_STATUSES, ASSET_TYPES } = require('../../../constants/assets');
const ROLES = require('../../../constants/roles');
const marketplaceConfigService = require('../../marketplace-config/marketplace-config.service');
const notificationService = require('../../notifications/notification.service');
const assetService = require('../asset.service');

const ownerId = '11111111-1111-4111-8111-111111111111';
const assetId = '22222222-2222-4222-8222-222222222222';
const categoryId = '55555555-5555-4555-8555-555555555555';
const requiredAttributeId = '66666666-6666-4666-8666-666666666666';
const optionalAttributeId = '77777777-7777-4777-8777-777777777777';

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
    categoryId,
    name: 'Document Courier Fleet',
    description: 'Fleet for secure document delivery',
    assetType: ASSET_TYPES.COURIER_SERVICE,
    status: ASSET_STATUSES.ACTIVE,
    baseLocation: 'Jakarta',
    serviceArea: 'Jabodetabek',
    capacityValue: 10,
    capacityUnit: 'package',
    metadata: null,
    submittedAt: null,
    reviewerId: null,
    reviewedAt: null,
    reviewNote: null,
    createdAt: new Date('2026-07-01T00:00:00.000Z'),
    updatedAt: new Date('2026-07-01T00:00:00.000Z'),
    owner: null,
    reviewer: null,
    category: null,
    attributeValues: [],
    ...overrides
  };
}

function createCategory(overrides = {}) {
  return {
    id: categoryId,
    name: 'Equipment Rental',
    slug: 'equipment-rental',
    description: null,
    durationUnit: 'day',
    status: 'ACTIVE',
    attributes: [
      {
        id: requiredAttributeId,
        categoryId,
        label: 'Max Load',
        isRequired: true,
        isFilterable: true,
        options: null,
        validation: {
          min: 0,
          max: 50
        },
        sortOrder: 0,
        attributeType: {
          id: '88888888-8888-4888-8888-888888888888',
          code: 'NUMERIC_SPEC',
          name: 'Numeric Spec',
          valueType: 'NUMBER'
        }
      },
      {
        id: optionalAttributeId,
        categoryId,
        label: 'Condition',
        isRequired: false,
        isFilterable: true,
        options: {
          values: ['GOOD', 'FAIR']
        },
        validation: null,
        sortOrder: 1,
        attributeType: {
          id: '99999999-9999-4999-8999-999999999999',
          code: 'SINGLE_SELECT_SPEC',
          name: 'Single Select Spec',
          valueType: 'SINGLE_SELECT'
        }
      }
    ],
    ...overrides
  };
}

describe('Asset service', () => {
  beforeEach(() => {
    jest.resetAllMocks();
    prisma.category.findUnique.mockResolvedValue(createCategory());
    prisma.listingAttributeValue.findMany.mockResolvedValue([
      { categoryAttributeId: requiredAttributeId, value: 25 }
    ]);
    marketplaceConfigService.ensureConfig.mockResolvedValue({
      listingApprovalRequired: true,
      sellerKybRequired: true
    });
    notificationService.createForUser.mockResolvedValue({});
    prisma.$transaction.mockImplementation(async (operation) => {
      if (typeof operation === 'function') {
        return operation(prisma);
      }

      return Promise.all(operation);
    });
  });

  it.each([vendorAuth, adminAuth])(
    'reports tracking stock readiness only to the owner or Admin',
    async (auth) => {
      prisma.asset.findUnique.mockResolvedValue(
        createAsset({
          totalQuantity: 6,
          metadata: { tracking: { mode: 'SIMULATED' } }
        })
      );
      prisma.trackingUnit.count.mockResolvedValue(0);
      const result = await assetService.getById(assetId, auth);
      expect(result.trackingReadiness).toEqual({ requiredQuantity: 6, registeredQuantity: 0, ready: false });
      expect(prisma.trackingUnit.count).toHaveBeenCalledWith({ where: { assetId, retiredAt: null } });
    }
  );

  it('does not expose private tracking readiness to a Buyer or another Seller', async () => {
    prisma.asset.findUnique.mockResolvedValue(createAsset({ metadata: { tracking: { mode: 'SIMULATED' } } }));
    for (const auth of [buyerAuth, { ...vendorAuth, userId: 'another-seller' }]) {
      const result = await assetService.getById(assetId, auth);
      expect(result).not.toHaveProperty('trackingReadiness');
    }
    expect(prisma.trackingUnit.count).not.toHaveBeenCalled();
  });

  it('uses all non-retired units in a shared inventory pool for readiness', async () => {
    const poolId = 'pool-1';
    prisma.asset.findUnique.mockResolvedValue(
      createAsset({
        inventoryPoolId: poolId,
        totalQuantity: 6,
        metadata: { tracking: { mode: 'SIMULATED' } }
      })
    );
    prisma.inventoryPool.findUnique.mockResolvedValue({ totalQuantity: 6 });
    prisma.trackingUnit.count.mockResolvedValue(6);
    const result = await assetService.getById(assetId, vendorAuth);
    expect(result.trackingReadiness).toEqual({ requiredQuantity: 6, registeredQuantity: 6, ready: true });
    expect(prisma.trackingUnit.count).toHaveBeenCalledWith({
      where: {
        asset: { is: { inventoryPoolId: poolId, ownerId } },
        retiredAt: null
      }
    });
  });

  it('creates asset for verified vendors', async () => {
    prisma.asset.create.mockResolvedValue(createAsset());
    prisma.asset.findUnique.mockResolvedValue(createAsset());

    const result = await assetService.create(vendorAuth, createUser(), {
      name: 'Document Courier Fleet',
      description: 'Fleet for secure document delivery',
      assetType: ASSET_TYPES.COURIER_SERVICE,
      baseLocation: 'Jakarta',
      serviceArea: 'Jabodetabek',
      capacityValue: 10,
      capacityUnit: 'package',
      terms: ['Buyer menyediakan akses lokasi bongkar muat.'],
      metadata: { imageUrl: '/images/courier.jpg' }
    });

    expect(prisma.asset.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          ownerId,
          name: 'Document Courier Fleet',
          assetType: ASSET_TYPES.COURIER_SERVICE,
          metadata: {
            imageUrl: '/images/courier.jpg',
            terms: ['Buyer menyediakan akses lokasi bongkar muat.']
          }
        })
      })
    );
    expect(result.id).toBe(assetId);
    expect(result.capacityValue).toBe(10);
  });

  it.each(['submit', 'approve'])('revalidates current required specifications during %s', async (action) => {
    prisma.asset.findUnique.mockResolvedValue(
      createAsset({ status: action === 'submit' ? 'DRAFT' : 'PENDING_APPROVAL' })
    );
    prisma.listingAttributeValue.findMany.mockResolvedValue([]);
    const operation =
      action === 'submit'
        ? assetService.submit(assetId, vendorAuth, createUser())
        : assetService.review(assetId, adminAuth, { decision: 'APPROVE' });
    await expect(operation).rejects.toMatchObject({ statusCode: 400 });
    expect(prisma.asset.updateMany).not.toHaveBeenCalled();
  });

  it('does not publish a legacy listing without a category', async () => {
    prisma.asset.findUnique.mockResolvedValue(createAsset({ categoryId: null, status: 'DRAFT' }));
    await expect(assetService.submit(assetId, vendorAuth, createUser())).rejects.toMatchObject({
      statusCode: 409
    });
    expect(prisma.asset.updateMany).not.toHaveBeenCalled();
  });

  it('does not allow submitting an incomplete draft missing description or baseLocation', async () => {
    prisma.asset.findUnique.mockResolvedValue(createAsset({ description: '   ', status: 'DRAFT' }));
    await expect(assetService.submit(assetId, vendorAuth, createUser())).rejects.toMatchObject({
      statusCode: 409
    });

    prisma.asset.findUnique.mockResolvedValue(createAsset({ baseLocation: '', status: 'DRAFT' }));
    await expect(assetService.submit(assetId, vendorAuth, createUser())).rejects.toMatchObject({
      statusCode: 409
    });
    expect(prisma.asset.updateMany).not.toHaveBeenCalled();
  });

  it('registers validated internal inventory without publishing or skipping category fields', async () => {
    prisma.category.findUnique.mockResolvedValue(createCategory());
    prisma.asset.create.mockResolvedValue(createAsset({ status: 'INVENTORY' }));
    prisma.asset.findUnique.mockResolvedValue(createAsset({ status: 'INVENTORY' }));
    const payload = {
      purpose: 'INVENTORY',
      name: 'Internal resource',
      categoryId,
      assetType: 'OTHER',
      baseLocation: 'Jakarta',
      attributeValues: [{ categoryAttributeId: requiredAttributeId, value: 25 }]
    };
    const result = await assetService.create(vendorAuth, createUser(), payload);
    expect(result.status).toBe('INVENTORY');
    expect(prisma.asset.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ ownerId, status: 'INVENTORY' })
    });
    expect(prisma.asset.updateMany).not.toHaveBeenCalled();
    await expect(
      assetService.create(vendorAuth, createUser(), { ...payload, attributeValues: [] })
    ).rejects.toMatchObject({ statusCode: 400 });
  });

  it('keeps internal inventory private and applies the existing publication approval policy', async () => {
    prisma.asset.findUnique.mockResolvedValue(createAsset({ status: 'INVENTORY' }));
    await expect(assetService.getById(assetId, buyerAuth)).rejects.toMatchObject({ statusCode: 403 });
    prisma.asset.updateMany.mockResolvedValue({ count: 1 });
    await assetService.submit(assetId, vendorAuth, createUser());
    expect(prisma.asset.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ status: 'PENDING_APPROVAL' }) })
    );
  });

  it('creates category-driven asset attributes for selected category', async () => {
    prisma.category.findUnique.mockResolvedValue(createCategory());
    prisma.asset.create.mockResolvedValue(
      createAsset({
        categoryId
      })
    );
    prisma.asset.findUnique.mockResolvedValue(
      createAsset({
        categoryId,
        category: createCategory({
          attributes: undefined
        }),
        attributeValues: [
          {
            id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
            assetId,
            categoryAttributeId: requiredAttributeId,
            value: 25,
            normalizedText: null,
            normalizedNumber: 25,
            normalizedBoolean: null,
            createdAt: new Date('2026-07-01T00:00:00.000Z'),
            updatedAt: new Date('2026-07-01T00:00:00.000Z'),
            categoryAttribute: createCategory().attributes[0]
          }
        ]
      })
    );

    const result = await assetService.create(vendorAuth, createUser(), {
      name: 'Forklift Rental',
      assetType: ASSET_TYPES.VEHICLE,
      categoryId,
      baseLocation: 'Jakarta',
      attributeValues: [
        {
          categoryAttributeId: requiredAttributeId,
          value: 25
        }
      ]
    });

    expect(prisma.category.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({
        include: {
          attributes: expect.objectContaining({
            where: {
              isActive: true
            }
          })
        }
      })
    );
    expect(prisma.listingAttributeValue.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          assetId,
          categoryAttributeId: requiredAttributeId,
          value: 25,
          normalizedNumber: 25
        })
      })
    );
    expect(result.categoryId).toBe(categoryId);
    expect(result.attributeValues).toHaveLength(1);
  });

  it('rejects category-driven asset creation when required attributes are missing', async () => {
    prisma.category.findUnique.mockResolvedValue(createCategory());

    await expect(
      assetService.create(vendorAuth, createUser(), {
        name: 'Forklift Rental',
        assetType: ASSET_TYPES.VEHICLE,
        categoryId,
        baseLocation: 'Jakarta'
      })
    ).rejects.toMatchObject({
      statusCode: 400,
      message: 'Required attribute "Max Load" is missing'
    });

    expect(prisma.asset.create).not.toHaveBeenCalled();
  });

  it('rejects category-driven asset values above the configured maximum', async () => {
    prisma.category.findUnique.mockResolvedValue(createCategory());

    await expect(
      assetService.create(vendorAuth, createUser(), {
        name: 'Forklift Rental',
        assetType: ASSET_TYPES.VEHICLE,
        categoryId,
        baseLocation: 'Jakarta',
        attributeValues: [
          {
            categoryAttributeId: requiredAttributeId,
            value: 75
          }
        ]
      })
    ).rejects.toMatchObject({
      statusCode: 400,
      message: 'Attribute "Max Load" must be at most 50'
    });

    expect(prisma.asset.create).not.toHaveBeenCalled();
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
      message: expect.stringContaining('Verifikasi usaha')
    });

    expect(prisma.asset.create).not.toHaveBeenCalled();
  });

  it('allows unverified sellers to create assets when seller KYB is disabled', async () => {
    marketplaceConfigService.ensureConfig.mockResolvedValue({
      listingApprovalRequired: true,
      sellerKybRequired: false
    });
    prisma.asset.create.mockResolvedValue(createAsset());
    prisma.asset.findUnique.mockResolvedValue(createAsset());

    const result = await assetService.create(
      vendorAuth,
      createUser({
        verificationStatus: 'UNVERIFIED'
      }),
      {
        name: 'Document Courier Fleet',
        assetType: ASSET_TYPES.COURIER_SERVICE,
        baseLocation: 'Jakarta'
      }
    );

    expect(result.id).toBe(assetId);
    expect(prisma.asset.create).toHaveBeenCalled();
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
          status: ASSET_STATUSES.ACTIVE,
          category: { is: { status: 'ACTIVE' } },
          owner: { is: { status: 'ACTIVE', verificationStatus: 'VERIFIED' } }
        }
      })
    );
    expect(result.items).toHaveLength(1);
  });

  it('filters assets by filterable category attribute ranges', async () => {
    prisma.categoryAttribute.findMany.mockResolvedValue([createCategory().attributes[0]]);
    prisma.asset.count.mockResolvedValue(1);
    prisma.asset.findMany.mockResolvedValue([
      createAsset({
        categoryId
      })
    ]);

    await assetService.list(
      {
        categoryId,
        attributeFilters: [
          {
            categoryAttributeId: requiredAttributeId,
            min: 20,
            max: 30
          }
        ],
        page: 1,
        limit: 20
      },
      buyerAuth
    );

    expect(prisma.categoryAttribute.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: {
            in: [requiredAttributeId]
          },
          isActive: true
        }
      })
    );
    expect(prisma.asset.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          categoryId,
          status: ASSET_STATUSES.ACTIVE,
          category: { is: { status: 'ACTIVE' } },
          owner: { is: { status: 'ACTIVE', verificationStatus: 'VERIFIED' } },
          AND: [
            {
              attributeValues: {
                some: {
                  categoryAttributeId: requiredAttributeId,
                  normalizedNumber: {
                    gte: 20,
                    lte: 30
                  }
                }
              }
            }
          ]
        }
      })
    );
  });

  it('rejects filters for non-filterable category attributes', async () => {
    prisma.categoryAttribute.findMany.mockResolvedValue([
      {
        ...createCategory().attributes[0],
        isFilterable: false
      }
    ]);

    await expect(
      assetService.list(
        {
          categoryId,
          attributeFilters: [
            {
              categoryAttributeId: requiredAttributeId,
              min: 20
            }
          ],
          page: 1,
          limit: 20
        },
        buyerAuth
      )
    ).rejects.toMatchObject({
      statusCode: 400,
      message: 'Attribute "Max Load" is not filterable'
    });

    expect(prisma.asset.findMany).not.toHaveBeenCalled();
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

  it('returns active owner edits to pending approval when approval is required', async () => {
    prisma.asset.findUnique.mockResolvedValueOnce(createAsset()).mockResolvedValueOnce(
      createAsset({
        name: 'Updated Asset',
        status: ASSET_STATUSES.PENDING_APPROVAL
      })
    );
    prisma.asset.update.mockResolvedValue(
      createAsset({
        name: 'Updated Asset',
        status: ASSET_STATUSES.PENDING_APPROVAL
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
        data: expect.objectContaining({
          name: 'Updated Asset',
          status: ASSET_STATUSES.PENDING_APPROVAL,
          reviewerId: null,
          reviewedAt: null,
          reviewNote: null
        })
      })
    );
    expect(result.name).toBe('Updated Asset');
    expect(result.status).toBe(ASSET_STATUSES.PENDING_APPROVAL);
  });

  it('stores the base rate while preserving a validated address during metadata edits', async () => {
    const address = { provinceCode: '31', street: 'Jalan Contoh 12' };
    const rentalPricing = { unitPriceAmount: 150000 };
    prisma.asset.findUnique.mockResolvedValue(createAsset({ metadata: { address, rentalPricing } }));
    prisma.asset.update.mockResolvedValue(createAsset());
    await assetService.update(assetId, vendorAuth, createUser(), {
      metadata: { source: 'edited' },
      terms: ['Tidak merokok.'],
      defaultPriceAmount: 175000
    });
    expect(prisma.asset.update).toHaveBeenLastCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          metadata: {
            source: 'edited',
            terms: ['Tidak merokok.'],
            address,
            rentalPricing: { unitPriceAmount: 175000 }
          }
        })
      })
    );
    await assetService.update(assetId, vendorAuth, createUser(), { metadata: { source: 'edited again' } });
    expect(prisma.asset.update).toHaveBeenLastCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ metadata: { source: 'edited again', address, rentalPricing } })
      })
    );
  });

  it('updates listing terms without discarding existing metadata', async () => {
    prisma.asset.findUnique
      .mockResolvedValueOnce(createAsset({ metadata: { imageUrl: '/images/courier.jpg', source: 'seed' } }))
      .mockResolvedValueOnce(createAsset({ metadata: { imageUrl: '/images/courier.jpg', source: 'seed' } }))
      .mockResolvedValueOnce(
        createAsset({
          metadata: {
            imageUrl: '/images/courier.jpg',
            source: 'seed',
            terms: ['Konfirmasi perubahan jadwal paling lambat H-1.']
          }
        })
      );
    prisma.asset.update.mockResolvedValue(createAsset());

    await assetService.update(assetId, vendorAuth, createUser(), {
      terms: ['Konfirmasi perubahan jadwal paling lambat H-1.']
    });

    expect(prisma.asset.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          metadata: {
            imageUrl: '/images/courier.jpg',
            source: 'seed',
            terms: ['Konfirmasi perubahan jadwal paling lambat H-1.']
          }
        })
      })
    );
  });

  it('submits a draft listing for approval when approval is required', async () => {
    prisma.asset.findUnique
      .mockResolvedValueOnce(createAsset({ status: ASSET_STATUSES.DRAFT }))
      .mockResolvedValueOnce(createAsset({ status: ASSET_STATUSES.DRAFT }))
      .mockResolvedValueOnce(
        createAsset({
          status: ASSET_STATUSES.PENDING_APPROVAL,
          submittedAt: new Date('2026-07-14T02:00:00.000Z')
        })
      );
    prisma.asset.updateMany.mockResolvedValue({ count: 1 });

    const result = await assetService.submit(assetId, vendorAuth, createUser());

    expect(prisma.asset.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: assetId,
          status: ASSET_STATUSES.DRAFT
        },
        data: expect.objectContaining({
          status: ASSET_STATUSES.PENDING_APPROVAL,
          reviewerId: null,
          reviewedAt: null,
          reviewNote: null
        })
      })
    );
    expect(result.status).toBe(ASSET_STATUSES.PENDING_APPROVAL);
  });

  it('rejects listing submission from an unverified seller when KYB is required', async () => {
    prisma.asset.findUnique.mockResolvedValue(createAsset({ status: ASSET_STATUSES.DRAFT }));

    await expect(
      assetService.submit(
        assetId,
        vendorAuth,
        createUser({
          verificationStatus: 'PENDING'
        })
      )
    ).rejects.toMatchObject({
      statusCode: 403,
      message: expect.stringContaining('Verifikasi usaha')
    });

    expect(prisma.asset.updateMany).not.toHaveBeenCalled();
  });

  it('activates a submitted listing immediately when approval is disabled', async () => {
    marketplaceConfigService.ensureConfig.mockResolvedValue({
      listingApprovalRequired: false,
      sellerKybRequired: true
    });
    prisma.asset.findUnique
      .mockResolvedValueOnce(createAsset({ status: ASSET_STATUSES.DRAFT }))
      .mockResolvedValueOnce(createAsset({ status: ASSET_STATUSES.DRAFT }))
      .mockResolvedValueOnce(createAsset({ status: ASSET_STATUSES.ACTIVE }));
    prisma.asset.updateMany.mockResolvedValue({ count: 1 });

    const result = await assetService.submit(assetId, vendorAuth, createUser());

    expect(prisma.asset.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: ASSET_STATUSES.ACTIVE
        })
      })
    );
    expect(result.status).toBe(ASSET_STATUSES.ACTIVE);
  });

  it('blocks updates while a listing is under review', async () => {
    prisma.asset.findUnique.mockResolvedValue(createAsset({ status: ASSET_STATUSES.PENDING_APPROVAL }));

    await expect(
      assetService.update(assetId, vendorAuth, createUser(), {
        name: 'Changed During Review'
      })
    ).rejects.toMatchObject({
      statusCode: 409,
      message: 'Listing under review cannot be updated'
    });

    expect(prisma.asset.update).not.toHaveBeenCalled();
  });

  it('allows admins to approve a pending listing and notifies the owner', async () => {
    prisma.asset.findUnique
      .mockResolvedValueOnce(createAsset({ status: ASSET_STATUSES.PENDING_APPROVAL }))
      .mockResolvedValueOnce(createAsset({ status: ASSET_STATUSES.PENDING_APPROVAL }))
      .mockResolvedValueOnce(
        createAsset({
          status: ASSET_STATUSES.ACTIVE,
          reviewerId: adminAuth.userId,
          reviewedAt: new Date('2026-07-14T03:00:00.000Z')
        })
      );
    prisma.asset.updateMany.mockResolvedValue({ count: 1 });

    const result = await assetService.review(assetId, adminAuth, {
      decision: 'APPROVE',
      reviewNote: 'Listing information is complete'
    });

    expect(prisma.asset.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: assetId,
          status: ASSET_STATUSES.PENDING_APPROVAL
        },
        data: expect.objectContaining({
          status: ASSET_STATUSES.ACTIVE,
          reviewerId: adminAuth.userId,
          reviewNote: 'Listing information is complete'
        })
      })
    );
    expect(notificationService.createForUser).toHaveBeenCalledWith(
      prisma,
      expect.objectContaining({
        userId: ownerId,
        type: 'LISTING_APPROVED',
        referenceType: 'ASSET',
        referenceId: assetId
      })
    );
    expect(result.status).toBe(ASSET_STATUSES.ACTIVE);
  });

  it('allows admins to reject a pending listing with a review note', async () => {
    prisma.asset.findUnique
      .mockResolvedValueOnce(createAsset({ status: ASSET_STATUSES.PENDING_APPROVAL }))
      .mockResolvedValueOnce(
        createAsset({
          status: ASSET_STATUSES.REJECTED,
          reviewerId: adminAuth.userId,
          reviewNote: 'Pricing information is incomplete'
        })
      );
    prisma.asset.updateMany.mockResolvedValue({ count: 1 });

    const result = await assetService.review(assetId, adminAuth, {
      decision: 'REJECT',
      reviewNote: 'Pricing information is incomplete'
    });

    expect(prisma.asset.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: ASSET_STATUSES.REJECTED,
          reviewerId: adminAuth.userId,
          reviewNote: 'Pricing information is incomplete'
        })
      })
    );
    expect(notificationService.createForUser).toHaveBeenCalledWith(
      prisma,
      expect.objectContaining({
        userId: ownerId,
        type: 'LISTING_REJECTED'
      })
    );
    expect(result.status).toBe(ASSET_STATUSES.REJECTED);
  });

  it('prevents a second review after another admin wins the transition', async () => {
    prisma.asset.findUnique.mockResolvedValue(createAsset({ status: ASSET_STATUSES.PENDING_APPROVAL }));
    prisma.asset.updateMany.mockResolvedValue({ count: 0 });

    await expect(
      assetService.review(assetId, adminAuth, {
        decision: 'REJECT',
        reviewNote: 'Required information is incomplete'
      })
    ).rejects.toMatchObject({
      statusCode: 409,
      message: 'Listing has already been reviewed'
    });

    expect(notificationService.createForUser).not.toHaveBeenCalled();
  });

  it('deactivates active listings without discarding review metadata', async () => {
    prisma.asset.findUnique
      .mockResolvedValueOnce(createAsset({ status: ASSET_STATUSES.ACTIVE }))
      .mockResolvedValueOnce(createAsset({ status: ASSET_STATUSES.INACTIVE }));
    prisma.asset.updateMany.mockResolvedValue({ count: 1 });

    const result = await assetService.deactivate(assetId, vendorAuth);

    expect(prisma.asset.updateMany).toHaveBeenCalledWith({
      where: {
        id: assetId,
        status: ASSET_STATUSES.ACTIVE
      },
      data: {
        status: ASSET_STATUSES.INACTIVE
      }
    });
    expect(result.status).toBe(ASSET_STATUSES.INACTIVE);
  });

  describe('archive', () => {
    it('keeps a listing that still has unfinished orders', async () => {
      prisma.asset.findUnique.mockResolvedValue({ id: assetId, ownerId, status: ASSET_STATUSES.ACTIVE });
      prisma.rentalOrder.count.mockResolvedValue(1);
      prisma.order.count.mockResolvedValue(1);

      await expect(assetService.archive(assetId, vendorAuth)).rejects.toMatchObject({
        statusCode: 409,
        message: expect.stringContaining('masih punya 2 pesanan yang berjalan')
      });
      expect(prisma.asset.update).not.toHaveBeenCalled();
      expect(prisma.$queryRaw).toHaveBeenCalled();
      expect(prisma.rentalOrder.count).toHaveBeenCalledWith({
        where: { assetId, status: { in: ['PENDING_PAYMENT', 'CONFIRMED'] } }
      });
    });

    it('rejects archiving when an active or scheduled auction exists on the listing', async () => {
      prisma.asset.findUnique.mockResolvedValue({ id: assetId, ownerId, status: ASSET_STATUSES.ACTIVE });
      prisma.rentalOrder.count.mockResolvedValue(0);
      prisma.order.count.mockResolvedValue(0);
      prisma.auction.count.mockResolvedValue(1);

      await expect(assetService.archive(assetId, vendorAuth)).rejects.toMatchObject({
        statusCode: 409,
        message: expect.stringContaining('lelang aktif')
      });
      expect(prisma.asset.update).not.toHaveBeenCalled();
    });
  });

  it('rejects standard field updates when a concurrent status change is detected under FOR UPDATE', async () => {
    prisma.asset.findUnique.mockResolvedValue(createAsset({ status: ASSET_STATUSES.ACTIVE }));
    prisma.$queryRaw.mockResolvedValueOnce([{ id: assetId, status: ASSET_STATUSES.ARCHIVED, categoryId }]);

    await expect(
      assetService.update(assetId, vendorAuth, createUser(), { name: 'Resurrected' })
    ).rejects.toMatchObject({
      statusCode: 409,
      message: 'Listing berubah. Muat ulang sebelum menyimpan.'
    });
    expect(prisma.asset.update).not.toHaveBeenCalled();
  });
});
