jest.mock('../../../config/prisma', () => ({
  $queryRaw: jest.fn(),
  $transaction: jest.fn(),
  auction: {
    findFirst: jest.fn(),
    updateMany: jest.fn()
  },
  bid: {
    updateMany: jest.fn()
  },
  category: {
    findUnique: jest.fn()
  },
  jobRequestAttributeValue: {
    create: jest.fn(),
    deleteMany: jest.fn(),
    findMany: jest.fn(),
    upsert: jest.fn()
  },
  serviceRequest: {
    count: jest.fn(),
    create: jest.fn(),
    findMany: jest.fn(),
    findUnique: jest.fn(),
    groupBy: jest.fn(),
    update: jest.fn(),
    updateMany: jest.fn()
  }
}));

jest.mock('../../marketplace-config/marketplace-config.service', () => ({
  ensureConfig: jest.fn()
}));

const prisma = require('../../../config/prisma');
const { ASSET_TYPES } = require('../../../constants/assets');
const { AUCTION_STATUSES, AUCTION_TYPES } = require('../../../constants/auctions');
const { BID_STATUSES } = require('../../../constants/bids');
const ROLES = require('../../../constants/roles');
const {
  PUBLIC_SERVICE_REQUEST_STATUSES,
  SERVICE_REQUEST_STATUSES
} = require('../../../constants/service-requests');
const marketplaceConfigService = require('../../marketplace-config/marketplace-config.service');
const buyerRequestWorkspaceService = require('../buyer-request-workspace.service');
const serviceRequestService = require('../service-request.service');

const buyerId = '11111111-1111-4111-8111-111111111111';
const otherBuyerId = '22222222-2222-4222-8222-222222222222';
const vendorId = '33333333-3333-4333-8333-333333333333';
const adminId = '44444444-4444-4444-8444-444444444444';
const serviceRequestId = '55555555-5555-4555-8555-555555555555';
const categoryId = '66666666-6666-4666-8666-666666666666';
const loadAttributeId = '77777777-7777-4777-8777-777777777777';
const locationAttributeId = '88888888-8888-4888-8888-888888888888';
const auctionId = '99999999-9999-4999-8999-999999999999';

const buyerAuth = {
  userId: buyerId,
  roles: [ROLES.BUYER]
};

const otherBuyerAuth = {
  userId: otherBuyerId,
  roles: [ROLES.BUYER]
};

const vendorAuth = {
  userId: vendorId,
  roles: [ROLES.VENDOR]
};

const adminAuth = {
  userId: adminId,
  roles: [ROLES.ADMIN]
};

function createUser(overrides = {}) {
  return {
    id: buyerId,
    roles: [ROLES.BUYER],
    verificationStatus: 'VERIFIED',
    ...overrides
  };
}

function createServiceRequest(overrides = {}) {
  return {
    id: serviceRequestId,
    buyerId,
    categoryId: null,
    requestType: ASSET_TYPES.COURIER_SERVICE,
    title: 'Secure document delivery request',
    description: 'Need sealed document delivery service',
    originLocation: 'Jakarta',
    destinationLocation: 'Bandung',
    startAt: new Date('2030-07-02T01:00:00.000Z'),
    endAt: new Date('2030-07-02T03:00:00.000Z'),
    maxBudget: 150000,
    currency: 'IDR',
    status: SERVICE_REQUEST_STATUSES.DRAFT,
    metadata: null,
    openedAt: null,
    cancelledAt: null,
    closedAt: null,
    createdAt: new Date('2026-07-01T00:00:00.000Z'),
    updatedAt: new Date('2026-07-01T00:00:00.000Z'),
    buyer: {
      id: buyerId,
      name: 'Buyer User',
      email: 'buyer@example.com',
      verificationStatus: 'VERIFIED'
    },
    category: null,
    requestedAttributeValues: [],
    ...overrides
  };
}

function createCategory(overrides = {}) {
  return {
    id: categoryId,
    name: 'Equipment Rental',
    slug: 'equipment-rental',
    description: 'Configurable validation category for equipment rental',
    durationUnit: 'day',
    status: 'ACTIVE',
    attributes: [
      {
        id: loadAttributeId,
        categoryId,
        attributeTypeId: '99999999-9999-4999-8999-999999999991',
        label: 'Max Load',
        isRequired: true,
        isFilterable: true,
        options: null,
        validation: { min: 0 },
        sortOrder: 0,
        attributeType: {
          id: '99999999-9999-4999-8999-999999999991',
          code: 'NUMERIC_SPEC',
          name: 'Numeric Spec',
          valueType: 'NUMBER'
        }
      },
      {
        id: locationAttributeId,
        categoryId,
        attributeTypeId: '99999999-9999-4999-8999-999999999992',
        label: 'Equipment Location',
        isRequired: true,
        isFilterable: true,
        options: null,
        validation: null,
        sortOrder: 1,
        attributeType: {
          id: '99999999-9999-4999-8999-999999999992',
          code: 'LOCATION',
          name: 'Location',
          valueType: 'LOCATION'
        }
      }
    ],
    ...overrides
  };
}

describe('Service request service', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    prisma.$queryRaw.mockResolvedValue([{ id: categoryId, status: 'ACTIVE' }]);
    prisma.category.findUnique.mockResolvedValue(createCategory({ attributes: [] }));
    marketplaceConfigService.ensureConfig.mockResolvedValue({
      buyerKycRequired: false,
      buyerKycThresholdAmount: null,
      defaultCurrency: 'IDR'
    });
    prisma.$transaction.mockImplementation(async (operationsOrCallback) => {
      if (typeof operationsOrCallback === 'function') {
        return operationsOrCallback(prisma);
      }

      return Promise.all(operationsOrCallback);
    });
  });

  it('creates a draft service request for buyer users', async () => {
    prisma.serviceRequest.create.mockResolvedValue(createServiceRequest());

    const result = await serviceRequestService.create(buyerAuth, createUser(), {
      requestType: ASSET_TYPES.COURIER_SERVICE,
      title: 'Secure document delivery request',
      description: 'Need sealed document delivery service',
      originLocation: 'Jakarta',
      destinationLocation: 'Bandung',
      startAt: new Date('2030-07-02T01:00:00.000Z'),
      endAt: new Date('2030-07-02T03:00:00.000Z'),
      maxBudget: 150000,
      currency: 'IDR'
    });

    expect(prisma.serviceRequest.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          buyerId,
          requestType: ASSET_TYPES.COURIER_SERVICE,
          status: SERVICE_REQUEST_STATUSES.DRAFT,
          openedAt: null
        })
      })
    );
    expect(result.id).toBe(serviceRequestId);
    expect(result.status).toBe(SERVICE_REQUEST_STATUSES.DRAFT);
  });

  it.each(['TEXT', 'SINGLE_SELECT'])(
    'accepts an explicit no-preference answer for required %s fields',
    async (valueType) => {
      prisma.category.findUnique.mockResolvedValue(
        createCategory({
          attributes: [
            {
              id: loadAttributeId,
              label: 'Merek',
              isRequired: true,
              attributeType: { valueType },
              options: { values: ['HINO'] }
            }
          ]
        })
      );
      prisma.serviceRequest.create.mockResolvedValue(createServiceRequest());
      prisma.serviceRequest.findUnique.mockResolvedValue(createServiceRequest());
      await serviceRequestService.create(buyerAuth, createUser(), {
        categoryId,
        title: 'Angkutan gudang',
        description: 'Merek tidak dibatasi',
        originLocation: 'Jakarta',
        startAt: new Date('2099-01-01'),
        endAt: new Date('2099-01-02'),
        maxBudget: 150000,
        currency: 'IDR',
        requestedAttributeValues: [{ categoryAttributeId: loadAttributeId, value: { preference: 'ANY' } }]
      });
      expect(prisma.jobRequestAttributeValue.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            serviceRequestId,
            value: { preference: 'ANY' },
            normalizedText: null
          })
        })
      );
    }
  );

  it.each(['NUMBER', 'BOOLEAN', 'LOCATION'])(
    'does not waive a required %s constraint through no preference',
    async (valueType) => {
      prisma.category.findUnique.mockResolvedValue(
        createCategory({
          attributes: [
            { id: loadAttributeId, label: 'Kapasitas', isRequired: true, attributeType: { valueType } }
          ]
        })
      );
      await expect(
        serviceRequestService.create(buyerAuth, createUser(), {
          categoryId,
          title: 'Angkutan',
          originLocation: 'Jakarta',
          startAt: new Date('2099-01-01'),
          endAt: new Date('2099-01-02'),
          maxBudget: 150000,
          requestedAttributeValues: [{ categoryAttributeId: loadAttributeId, value: { preference: 'ANY' } }]
        })
      ).rejects.toMatchObject({ statusCode: 400 });
      expect(prisma.serviceRequest.create).not.toHaveBeenCalled();
    }
  );

  it('allows an unverified buyer to save a high-budget service request as draft', async () => {
    marketplaceConfigService.ensureConfig.mockResolvedValue({
      buyerKycRequired: false,
      buyerKycThresholdAmount: 150000,
      defaultCurrency: 'IDR'
    });
    prisma.serviceRequest.create.mockResolvedValue(createServiceRequest());

    const result = await serviceRequestService.create(
      buyerAuth,
      createUser({
        verificationStatus: 'UNVERIFIED'
      }),
      {
        requestType: ASSET_TYPES.COURIER_SERVICE,
        title: 'Secure document delivery request',
        startAt: new Date('2030-07-02T01:00:00.000Z'),
        endAt: new Date('2030-07-02T03:00:00.000Z'),
        maxBudget: 150000
      }
    );

    expect(result.status).toBe(SERVICE_REQUEST_STATUSES.DRAFT);
    expect(prisma.serviceRequest.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          currency: 'IDR',
          status: SERVICE_REQUEST_STATUSES.DRAFT
        })
      })
    );
  });

  it('creates an open service request when requested', async () => {
    prisma.serviceRequest.findUnique.mockResolvedValue(
      createServiceRequest({ categoryId, status: SERVICE_REQUEST_STATUSES.OPEN })
    );
    prisma.serviceRequest.create.mockResolvedValue(
      createServiceRequest({
        status: SERVICE_REQUEST_STATUSES.OPEN,
        openedAt: new Date('2026-07-01T01:00:00.000Z')
      })
    );

    const result = await serviceRequestService.create(buyerAuth, createUser(), {
      categoryId,
      requestType: ASSET_TYPES.COURIER_SERVICE,
      title: 'Secure document delivery request',
      startAt: new Date('2030-07-02T01:00:00.000Z'),
      endAt: new Date('2030-07-02T03:00:00.000Z'),
      status: SERVICE_REQUEST_STATUSES.OPEN
    });

    expect(prisma.serviceRequest.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: SERVICE_REQUEST_STATUSES.OPEN,
          openedAt: expect.any(Date)
        })
      })
    );
    expect(result.status).toBe(SERVICE_REQUEST_STATUSES.OPEN);
  });

  it('rejects direct opening when the service schedule has already started', async () => {
    await expect(
      serviceRequestService.create(buyerAuth, createUser(), {
        requestType: ASSET_TYPES.COURIER_SERVICE,
        title: 'Expired service request',
        startAt: new Date(Date.now() - 60 * 60 * 1000),
        endAt: new Date(Date.now() + 60 * 60 * 1000),
        status: SERVICE_REQUEST_STATUSES.OPEN
      })
    ).rejects.toMatchObject({
      statusCode: 409,
      message: 'Service request schedule must start in the future before opening'
    });

    expect(prisma.serviceRequest.create).not.toHaveBeenCalled();
  });

  it('rejects direct creation of an open request at the KYC threshold', async () => {
    marketplaceConfigService.ensureConfig.mockResolvedValue({
      buyerKycRequired: false,
      buyerKycThresholdAmount: 150000,
      defaultCurrency: 'IDR'
    });

    await expect(
      serviceRequestService.create(
        buyerAuth,
        createUser({
          verificationStatus: 'PENDING'
        }),
        {
          requestType: ASSET_TYPES.COURIER_SERVICE,
          title: 'Secure document delivery request',
          startAt: new Date('2030-07-02T01:00:00.000Z'),
          endAt: new Date('2030-07-02T03:00:00.000Z'),
          maxBudget: 150000,
          status: SERVICE_REQUEST_STATUSES.OPEN
        }
      )
    ).rejects.toMatchObject({
      statusCode: 403,
      message: expect.stringContaining('KYC')
    });

    expect(prisma.serviceRequest.create).not.toHaveBeenCalled();
  });

  it('creates a categorized service request with requested attribute values', async () => {
    const category = createCategory();

    prisma.category.findUnique.mockResolvedValue(category);
    prisma.serviceRequest.create.mockResolvedValue(createServiceRequest({ categoryId }));
    prisma.jobRequestAttributeValue.create.mockResolvedValue({});
    prisma.serviceRequest.findUnique.mockResolvedValue(
      createServiceRequest({
        categoryId,
        category,
        requestedAttributeValues: [
          {
            id: '99999999-9999-4999-8999-999999999993',
            serviceRequestId,
            categoryAttributeId: loadAttributeId,
            value: 25,
            normalizedText: null,
            normalizedNumber: 25,
            normalizedBoolean: null,
            createdAt: new Date('2026-07-01T00:00:00.000Z'),
            updatedAt: new Date('2026-07-01T00:00:00.000Z'),
            categoryAttribute: category.attributes[0]
          }
        ]
      })
    );

    const result = await serviceRequestService.create(buyerAuth, createUser(), {
      categoryId,
      requestType: ASSET_TYPES.COURIER_SERVICE,
      title: 'Equipment request',
      startAt: new Date('2030-07-02T01:00:00.000Z'),
      endAt: new Date('2030-07-02T03:00:00.000Z'),
      requestedAttributeValues: [
        {
          categoryAttributeId: loadAttributeId,
          value: 25
        },
        {
          categoryAttributeId: locationAttributeId,
          value: 'Jakarta Selatan'
        }
      ]
    });

    expect(prisma.category.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: categoryId
        },
        include: {
          attributes: expect.objectContaining({
            where: {
              isActive: true
            }
          })
        }
      })
    );
    expect(prisma.jobRequestAttributeValue.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          serviceRequestId,
          categoryAttributeId: loadAttributeId,
          normalizedNumber: 25
        })
      })
    );
    expect(result.categoryId).toBe(categoryId);
    expect(result.requestedAttributeValues).toHaveLength(1);
  });

  it('rejects categorized service request when a required attribute is missing', async () => {
    prisma.category.findUnique.mockResolvedValue(createCategory());

    await expect(
      serviceRequestService.create(buyerAuth, createUser(), {
        categoryId,
        requestType: ASSET_TYPES.COURIER_SERVICE,
        title: 'Equipment request',
        startAt: new Date('2030-07-02T01:00:00.000Z'),
        endAt: new Date('2030-07-02T03:00:00.000Z'),
        requestedAttributeValues: [
          {
            categoryAttributeId: loadAttributeId,
            value: 25
          }
        ]
      })
    ).rejects.toMatchObject({
      statusCode: 400,
      message: 'Required attribute "Equipment Location" is missing'
    });

    expect(prisma.serviceRequest.create).not.toHaveBeenCalled();
  });

  it('rejects categorized service request values below the configured minimum', async () => {
    prisma.category.findUnique.mockResolvedValue(createCategory());

    await expect(
      serviceRequestService.create(buyerAuth, createUser(), {
        categoryId,
        requestType: ASSET_TYPES.COURIER_SERVICE,
        title: 'Equipment request',
        startAt: new Date('2030-07-02T01:00:00.000Z'),
        endAt: new Date('2030-07-02T03:00:00.000Z'),
        requestedAttributeValues: [
          {
            categoryAttributeId: loadAttributeId,
            value: -1
          },
          {
            categoryAttributeId: locationAttributeId,
            value: 'Jakarta Selatan'
          }
        ]
      })
    ).rejects.toMatchObject({
      statusCode: 400,
      message: 'Attribute "Max Load" must be at least 0'
    });

    expect(prisma.serviceRequest.create).not.toHaveBeenCalled();
  });

  it('rejects service request creation by non-buyer users', async () => {
    await expect(
      serviceRequestService.create(vendorAuth, createUser({ roles: [ROLES.VENDOR] }), {
        requestType: ASSET_TYPES.COURIER_SERVICE,
        title: 'Secure document delivery request',
        startAt: new Date('2030-07-02T01:00:00.000Z'),
        endAt: new Date('2030-07-02T03:00:00.000Z')
      })
    ).rejects.toMatchObject({
      statusCode: 403,
      message: 'Buyer role is required'
    });

    expect(prisma.serviceRequest.create).not.toHaveBeenCalled();
  });

  it('filters service request list to public statuses for vendor users', async () => {
    prisma.serviceRequest.count.mockResolvedValue(1);
    prisma.serviceRequest.findMany.mockResolvedValue([
      createServiceRequest({
        status: SERVICE_REQUEST_STATUSES.OPEN
      })
    ]);

    const result = await serviceRequestService.list(
      {
        status: SERVICE_REQUEST_STATUSES.DRAFT,
        page: 1,
        limit: 20
      },
      vendorAuth
    );

    expect(prisma.serviceRequest.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          status: {
            in: PUBLIC_SERVICE_REQUEST_STATUSES
          }
        }
      })
    );
    expect(result.items).toHaveLength(1);
  });

  it('lists service requests owned by current buyer', async () => {
    prisma.serviceRequest.count.mockResolvedValue(1);
    prisma.serviceRequest.findMany.mockResolvedValue([createServiceRequest()]);

    const result = await serviceRequestService.listMine(buyerAuth, {
      status: SERVICE_REQUEST_STATUSES.DRAFT,
      page: 1,
      limit: 20
    });

    expect(prisma.serviceRequest.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          buyerId,
          status: SERVICE_REQUEST_STATUSES.DRAFT
        }
      })
    );
    expect(result.items).toHaveLength(1);
  });

  it('lists a filtered and paginated buyer request workspace with global facets', async () => {
    prisma.serviceRequest.count.mockResolvedValueOnce(2).mockResolvedValueOnce(1);
    prisma.serviceRequest.findMany.mockResolvedValue([
      createServiceRequest({ status: SERVICE_REQUEST_STATUSES.CLOSED })
    ]);
    prisma.serviceRequest.groupBy.mockResolvedValue([
      { status: SERVICE_REQUEST_STATUSES.DRAFT, _count: { _all: 2 } },
      { status: SERVICE_REQUEST_STATUSES.OPEN, _count: { _all: 1 } },
      { status: SERVICE_REQUEST_STATUSES.ON_AUCTION, _count: { _all: 3 } },
      { status: SERVICE_REQUEST_STATUSES.CLOSED, _count: { _all: 1 } }
    ]);

    const result = await buyerRequestWorkspaceService.list(buyerAuth, {
      q: 'venue',
      statusGroup: 'SELECTED',
      categoryId,
      sort: 'BUDGET_DESC',
      page: 2,
      limit: 6
    });

    expect(prisma.serviceRequest.findMany).toHaveBeenCalledWith({
      where: {
        buyerId,
        categoryId,
        auctions: {
          some: {
            orders: {
              some: {}
            }
          }
        },
        OR: expect.arrayContaining([
          { title: { contains: 'venue', mode: 'insensitive' } },
          { category: { is: { name: { contains: 'venue', mode: 'insensitive' } } } }
        ])
      },
      orderBy: [{ maxBudget: 'desc' }, { id: 'asc' }],
      skip: 6,
      take: 6,
      include: expect.any(Object)
    });
    expect(result.meta).toEqual({ page: 2, limit: 6, total: 2, totalPages: 1 });
    expect(result.facets).toEqual({
      all: 7,
      active: 4,
      drafts: 2,
      bidding: 3,
      selected: 1,
      completed: 1
    });
  });

  it('blocks unrelated buyer from viewing private draft service request', async () => {
    prisma.serviceRequest.findUnique.mockResolvedValue(createServiceRequest());

    await expect(serviceRequestService.getById(serviceRequestId, otherBuyerAuth)).rejects.toMatchObject({
      statusCode: 403,
      message: 'Service request access is not allowed'
    });
  });

  it('allows vendor to view open service request', async () => {
    prisma.serviceRequest.findUnique.mockResolvedValue(
      createServiceRequest({
        status: SERVICE_REQUEST_STATUSES.OPEN
      })
    );

    const result = await serviceRequestService.getById(serviceRequestId, vendorAuth);

    expect(result.id).toBe(serviceRequestId);
  });

  it('updates editable service request by owner', async () => {
    prisma.serviceRequest.findUnique.mockResolvedValueOnce(createServiceRequest()).mockResolvedValueOnce(
      createServiceRequest({
        title: 'Updated request'
      })
    );
    prisma.serviceRequest.updateMany.mockResolvedValue({ count: 1 });

    const result = await serviceRequestService.update(serviceRequestId, buyerAuth, createUser(), {
      title: 'Updated request'
    });

    expect(prisma.serviceRequest.updateMany).toHaveBeenCalledWith({
      where: {
        id: serviceRequestId,
        status: SERVICE_REQUEST_STATUSES.DRAFT,
        updatedAt: new Date('2026-07-01T00:00:00.000Z')
      },
      data: {
        title: 'Updated request',
        updatedAt: expect.any(Date)
      }
    });
    expect(result.title).toBe('Updated request');
  });

  it('rejects an open request update when its next schedule has already started', async () => {
    prisma.serviceRequest.findUnique.mockResolvedValue(
      createServiceRequest({
        status: SERVICE_REQUEST_STATUSES.OPEN,
        startAt: new Date(Date.now() - 60 * 60 * 1000),
        endAt: new Date(Date.now() + 60 * 60 * 1000)
      })
    );

    await expect(
      serviceRequestService.update(serviceRequestId, buyerAuth, createUser(), {
        title: 'Late schedule update'
      })
    ).rejects.toMatchObject({
      statusCode: 409,
      message: 'Service request schedule must start in the future before opening'
    });

    expect(prisma.serviceRequest.updateMany).not.toHaveBeenCalled();
  });

  it('rejects updates to an open high-budget request by an unverified buyer', async () => {
    marketplaceConfigService.ensureConfig.mockResolvedValue({
      buyerKycRequired: false,
      buyerKycThresholdAmount: 150000,
      defaultCurrency: 'IDR'
    });
    prisma.serviceRequest.findUnique.mockResolvedValue(
      createServiceRequest({
        status: SERVICE_REQUEST_STATUSES.OPEN
      })
    );

    await expect(
      serviceRequestService.update(
        serviceRequestId,
        buyerAuth,
        createUser({
          verificationStatus: 'UNVERIFIED'
        }),
        {
          title: 'Updated request'
        }
      )
    ).rejects.toMatchObject({
      statusCode: 403,
      message: expect.stringContaining('KYC')
    });

    expect(prisma.serviceRequest.updateMany).not.toHaveBeenCalled();
  });

  it('opens draft service request', async () => {
    prisma.serviceRequest.findUnique
      .mockResolvedValueOnce(createServiceRequest({ categoryId }))
      .mockResolvedValueOnce(
        createServiceRequest({
          status: SERVICE_REQUEST_STATUSES.OPEN,
          openedAt: new Date('2026-07-01T01:00:00.000Z')
        })
      );
    prisma.serviceRequest.updateMany.mockResolvedValue({ count: 1 });

    const result = await serviceRequestService.open(serviceRequestId, buyerAuth, createUser());

    expect(prisma.serviceRequest.updateMany).toHaveBeenCalledWith({
      where: {
        id: serviceRequestId,
        status: SERVICE_REQUEST_STATUSES.DRAFT,
        updatedAt: new Date('2026-07-01T00:00:00.000Z')
      },
      data: {
        status: SERVICE_REQUEST_STATUSES.OPEN,
        openedAt: expect.any(Date)
      }
    });
    expect(result.status).toBe(SERVICE_REQUEST_STATUSES.OPEN);
  });

  it('rejects opening a draft whose service schedule has already started', async () => {
    prisma.serviceRequest.findUnique.mockResolvedValue(
      createServiceRequest({
        startAt: new Date(Date.now() - 60 * 60 * 1000),
        endAt: new Date(Date.now() + 60 * 60 * 1000)
      })
    );

    await expect(serviceRequestService.open(serviceRequestId, buyerAuth, createUser())).rejects.toMatchObject(
      {
        statusCode: 409,
        message: 'Service request schedule must start in the future before opening'
      }
    );

    expect(prisma.serviceRequest.updateMany).not.toHaveBeenCalled();
  });

  it('rejects opening a high-budget draft by an unverified buyer', async () => {
    marketplaceConfigService.ensureConfig.mockResolvedValue({
      buyerKycRequired: false,
      buyerKycThresholdAmount: 150000,
      defaultCurrency: 'IDR'
    });
    prisma.serviceRequest.findUnique.mockResolvedValue(createServiceRequest());

    await expect(
      serviceRequestService.open(
        serviceRequestId,
        buyerAuth,
        createUser({
          verificationStatus: 'UNVERIFIED'
        })
      )
    ).rejects.toMatchObject({
      statusCode: 403,
      message: expect.stringContaining('KYC')
    });

    expect(prisma.serviceRequest.updateMany).not.toHaveBeenCalled();
  });

  it('cancels open service request', async () => {
    prisma.serviceRequest.findUnique
      .mockResolvedValueOnce(
        createServiceRequest({
          status: SERVICE_REQUEST_STATUSES.OPEN
        })
      )
      .mockResolvedValueOnce(
        createServiceRequest({
          status: SERVICE_REQUEST_STATUSES.CANCELLED,
          cancelledAt: new Date('2026-07-01T01:00:00.000Z')
        })
      );
    prisma.serviceRequest.updateMany.mockResolvedValue({ count: 1 });

    const result = await serviceRequestService.cancel(serviceRequestId, buyerAuth);

    expect(prisma.serviceRequest.updateMany).toHaveBeenCalledWith({
      where: {
        id: serviceRequestId,
        status: SERVICE_REQUEST_STATUSES.OPEN,
        updatedAt: new Date('2026-07-01T00:00:00.000Z')
      },
      data: {
        status: SERVICE_REQUEST_STATUSES.CANCELLED,
        cancelledAt: expect.any(Date)
      }
    });
    expect(result.status).toBe(SERVICE_REQUEST_STATUSES.CANCELLED);
  });

  it('cancels an active reverse auction together with its service request and rejects open bids', async () => {
    prisma.serviceRequest.findUnique
      .mockResolvedValueOnce(
        createServiceRequest({
          status: SERVICE_REQUEST_STATUSES.ON_AUCTION
        })
      )
      .mockResolvedValueOnce(
        createServiceRequest({
          status: SERVICE_REQUEST_STATUSES.ON_AUCTION
        })
      )
      .mockResolvedValueOnce(
        createServiceRequest({
          status: SERVICE_REQUEST_STATUSES.CANCELLED,
          cancelledAt: new Date('2026-07-01T01:00:00.000Z')
        })
      );
    prisma.auction.findFirst.mockResolvedValue({ id: auctionId });
    prisma.serviceRequest.updateMany.mockResolvedValue({ count: 1 });
    prisma.auction.updateMany.mockResolvedValue({ count: 1 });
    prisma.bid.updateMany.mockResolvedValue({ count: 2 });

    const result = await serviceRequestService.cancel(serviceRequestId, buyerAuth);

    expect(prisma.serviceRequest.updateMany).toHaveBeenCalledWith({
      where: {
        id: serviceRequestId,
        status: SERVICE_REQUEST_STATUSES.ON_AUCTION,
        updatedAt: new Date('2026-07-01T00:00:00.000Z')
      },
      data: {
        status: SERVICE_REQUEST_STATUSES.CANCELLED,
        cancelledAt: expect.any(Date)
      }
    });
    expect(prisma.auction.updateMany).toHaveBeenCalledWith({
      where: {
        id: auctionId,
        serviceRequestId,
        auctionType: AUCTION_TYPES.REVERSE,
        status: {
          in: [AUCTION_STATUSES.SCHEDULED, AUCTION_STATUSES.OPEN]
        }
      },
      data: {
        status: AUCTION_STATUSES.CANCELLED,
        cancelledAt: expect.any(Date)
      }
    });
    expect(prisma.bid.updateMany).toHaveBeenCalledWith({
      where: {
        auctionId,
        status: BID_STATUSES.ACTIVE
      },
      data: {
        status: BID_STATUSES.REJECTED
      }
    });
    expect(result.status).toBe(SERVICE_REQUEST_STATUSES.CANCELLED);
  });

  it('rejects cancellation when an on-auction request has no cancellable reverse auction', async () => {
    prisma.serviceRequest.findUnique.mockResolvedValue(
      createServiceRequest({
        status: SERVICE_REQUEST_STATUSES.ON_AUCTION
      })
    );
    prisma.auction.findFirst.mockResolvedValue(null);

    await expect(serviceRequestService.cancel(serviceRequestId, buyerAuth)).rejects.toMatchObject({
      statusCode: 409,
      message: 'Active reverse auction is no longer available for cancellation'
    });

    expect(prisma.serviceRequest.updateMany).not.toHaveBeenCalled();
    expect(prisma.auction.updateMany).not.toHaveBeenCalled();
    expect(prisma.bid.updateMany).not.toHaveBeenCalled();
  });

  it('rejects an update when the service request changes after it is read', async () => {
    prisma.serviceRequest.findUnique.mockResolvedValue(createServiceRequest());
    prisma.serviceRequest.updateMany.mockResolvedValue({ count: 0 });

    await expect(
      serviceRequestService.update(serviceRequestId, buyerAuth, createUser(), {
        title: 'Stale update'
      })
    ).rejects.toMatchObject({
      statusCode: 409,
      message: 'Service request changed while being updated. Please retry'
    });
  });

  it('rejects opening when the draft changes after it is read', async () => {
    prisma.serviceRequest.findUnique.mockResolvedValue(createServiceRequest({ categoryId }));
    prisma.serviceRequest.updateMany.mockResolvedValue({ count: 0 });

    await expect(serviceRequestService.open(serviceRequestId, buyerAuth, createUser())).rejects.toMatchObject(
      {
        statusCode: 409,
        message: 'Service request changed while being opened. Please retry'
      }
    );
  });

  it('rejects cancellation when the service request changes after it is read', async () => {
    prisma.serviceRequest.findUnique.mockResolvedValue(
      createServiceRequest({
        status: SERVICE_REQUEST_STATUSES.OPEN
      })
    );
    prisma.serviceRequest.updateMany.mockResolvedValue({ count: 0 });

    await expect(serviceRequestService.cancel(serviceRequestId, buyerAuth)).rejects.toMatchObject({
      statusCode: 409,
      message: 'Service request changed while being cancelled. Please retry'
    });
  });

  it('allows admin to cancel buyer service request', async () => {
    prisma.serviceRequest.findUnique.mockResolvedValueOnce(createServiceRequest()).mockResolvedValueOnce(
      createServiceRequest({
        status: SERVICE_REQUEST_STATUSES.CANCELLED,
        cancelledAt: new Date('2026-07-01T01:00:00.000Z')
      })
    );
    prisma.serviceRequest.updateMany.mockResolvedValue({ count: 1 });

    const result = await serviceRequestService.cancel(serviceRequestId, adminAuth);

    expect(result.status).toBe(SERVICE_REQUEST_STATUSES.CANCELLED);
  });
});
