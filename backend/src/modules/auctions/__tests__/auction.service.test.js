jest.mock('../../../config/prisma', () => ({
  user: { findMany: jest.fn() },
  $queryRaw: jest.fn(),
  $transaction: jest.fn(),
  assetAvailability: {
    create: jest.fn(),
    findFirst: jest.fn(),
    findUnique: jest.fn(),
    update: jest.fn(),
    updateMany: jest.fn()
  },
  auction: {
    count: jest.fn(),
    create: jest.fn(),
    findFirst: jest.fn(),
    findMany: jest.fn(),
    findUnique: jest.fn(),
    update: jest.fn(),
    updateMany: jest.fn()
  },
  bid: {
    findFirst: jest.fn(),
    findMany: jest.fn(),
    findUnique: jest.fn(),
    update: jest.fn(),
    updateMany: jest.fn()
  },
  categoryAttribute: {
    findMany: jest.fn()
  },
  notification: {
    create: jest.fn()
  },
  order: {
    create: jest.fn()
  },
  serviceRequest: {
    findUnique: jest.fn(),
    update: jest.fn(),
    updateMany: jest.fn()
  }
}));

jest.mock('../../marketplace-config/marketplace-config.service', () => ({
  ensureConfig: jest.fn()
}));

const prisma = require('../../../config/prisma');
const { ASSET_STATUSES, AVAILABILITY_STATUSES } = require('../../../constants/assets');
const { AUCTION_STATUSES, AUCTION_TYPES, PUBLIC_AUCTION_STATUSES } = require('../../../constants/auctions');
const { BID_STATUSES } = require('../../../constants/bids');
const { ORDER_TYPES } = require('../../../constants/orders');
const ROLES = require('../../../constants/roles');
const { SERVICE_REQUEST_STATUSES } = require('../../../constants/service-requests');
const marketplaceConfigService = require('../../marketplace-config/marketplace-config.service');
const auctionService = require('../auction.service');

const losingSellerId = '99999999-9999-4999-8999-999999999999';
const creatorId = '11111111-1111-4111-8111-111111111111';
const buyerId = '22222222-2222-4222-8222-222222222222';
const adminId = '33333333-3333-4333-8333-333333333333';
const assetId = '44444444-4444-4444-8444-444444444444';
const availabilityId = '55555555-5555-4555-8555-555555555555';
const auctionId = '66666666-6666-4666-8666-666666666666';
const serviceRequestId = '77777777-7777-4777-8777-777777777777';
const bidId = '88888888-8888-4888-8888-888888888888';
const orderId = '99999999-9999-4999-8999-999999999990';
const categoryId = '99999999-9999-4999-8999-999999999991';
const loadAttributeId = '99999999-9999-4999-8999-999999999992';

const vendorAuth = {
  userId: creatorId,
  roles: [ROLES.VENDOR]
};

const buyerAuth = {
  userId: buyerId,
  roles: [ROLES.BUYER]
};

const adminAuth = {
  userId: adminId,
  roles: [ROLES.ADMIN]
};

function createUser(overrides = {}) {
  return {
    id: creatorId,
    roles: [ROLES.VENDOR],
    verificationStatus: 'VERIFIED',
    ...overrides
  };
}

function createAsset(overrides = {}) {
  return {
    id: assetId,
    ownerId: creatorId,
    name: 'Document Courier Fleet',
    assetType: 'COURIER_SERVICE',
    status: ASSET_STATUSES.ACTIVE,
    baseLocation: 'Jakarta',
    serviceArea: 'Jabodetabek',
    categoryId: null,
    category: null,
    attributeValues: [],
    ...overrides
  };
}

function createAvailability(overrides = {}) {
  return {
    id: availabilityId,
    assetId,
    status: AVAILABILITY_STATUSES.AVAILABLE,
    startAt: new Date('2030-07-02T00:00:00.000Z'),
    endAt: new Date('2030-07-02T04:00:00.000Z'),
    priceAmount: 100000,
    currency: 'IDR',
    createdAt: new Date('2026-07-01T00:00:00.000Z'),
    updatedAt: new Date('2026-07-01T00:00:00.000Z'),
    asset: createAsset(),
    ...overrides
  };
}

function createServiceRequest(overrides = {}) {
  return {
    id: serviceRequestId,
    buyerId,
    categoryId,
    requestType: 'COURIER_SERVICE',
    title: 'Daily Document Pickup Request',
    description: 'Need recurring secure document pickup',
    originLocation: 'Jakarta',
    destinationLocation: 'Tangerang',
    startAt: new Date('2030-07-03T00:00:00.000Z'),
    endAt: new Date('2030-07-03T06:00:00.000Z'),
    maxBudget: 500000,
    currency: 'IDR',
    status: SERVICE_REQUEST_STATUSES.OPEN,
    openedAt: new Date('2026-07-01T00:00:00.000Z'),
    cancelledAt: null,
    closedAt: null,
    createdAt: new Date('2026-07-01T00:00:00.000Z'),
    updatedAt: new Date('2026-07-01T00:00:00.000Z'),
    buyer: null,
    category: null,
    requestedAttributeValues: [],
    ...overrides
  };
}

function createCategoryAttribute(overrides = {}) {
  return {
    id: loadAttributeId,
    categoryId,
    attributeTypeId: '99999999-9999-4999-8999-999999999993',
    label: 'Max Load',
    isRequired: true,
    isFilterable: true,
    options: null,
    validation: { min: 0 },
    sortOrder: 0,
    attributeType: {
      id: '99999999-9999-4999-8999-999999999993',
      code: 'NUMERIC_SPEC',
      name: 'Numeric Spec',
      valueType: 'NUMBER'
    },
    ...overrides
  };
}

function createAuction(overrides = {}) {
  return {
    id: auctionId,
    creatorId,
    assetId,
    availabilityId,
    serviceRequestId: null,
    title: 'Secure Document Delivery Auction',
    description: 'Auction for secure document delivery service',
    auctionType: AUCTION_TYPES.FORWARD,
    status: AUCTION_STATUSES.DRAFT,
    startAt: new Date('2030-07-02T01:00:00.000Z'),
    endAt: new Date('2030-07-02T03:00:00.000Z'),
    startingPrice: 100000,
    reservePrice: null,
    bidStepAmount: 5000,
    currency: 'IDR',
    publishedAt: null,
    cancelledAt: null,
    closedAt: null,
    createdAt: new Date('2026-07-01T00:00:00.000Z'),
    updatedAt: new Date('2026-07-01T00:00:00.000Z'),
    asset: createAsset(),
    availability: createAvailability({
      asset: undefined
    }),
    serviceRequest: null,
    creator: {
      id: creatorId,
      name: 'Vendor User',
      email: 'vendor@example.com',
      verificationStatus: 'VERIFIED'
    },
    ...overrides
  };
}

function createReverseAuction(overrides = {}) {
  return createAuction({
    creatorId: buyerId,
    assetId: null,
    availabilityId: null,
    serviceRequestId,
    title: 'Reverse Auction for Document Pickup',
    auctionType: AUCTION_TYPES.REVERSE,
    startAt: new Date('2030-07-02T12:00:00.000Z'),
    endAt: new Date('2030-07-02T20:00:00.000Z'),
    startingPrice: 500000,
    asset: null,
    availability: null,
    serviceRequest: createServiceRequest(),
    creator: {
      id: buyerId,
      name: 'Buyer User',
      email: 'buyer@example.com',
      verificationStatus: 'UNVERIFIED'
    },
    ...overrides
  });
}

function createBid(overrides = {}) {
  return {
    id: bidId,
    auctionId,
    bidderId: buyerId,
    assetId: null,
    amount: 150000,
    currency: 'IDR',
    status: BID_STATUSES.ACTIVE,
    submittedAt: new Date('2026-07-01T00:00:00.000Z'),
    asset: null,
    ...overrides
  };
}

describe('Auction service', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    prisma.user.findMany.mockResolvedValue([
      {
        id: buyerId,
        status: 'ACTIVE',
        verificationStatus: 'VERIFIED',
        roles: [{ role: { name: ROLES.BUYER } }]
      },
      {
        id: creatorId,
        status: 'ACTIVE',
        verificationStatus: 'VERIFIED',
        roles: [{ role: { name: ROLES.VENDOR } }]
      }
    ]);
    marketplaceConfigService.ensureConfig.mockResolvedValue({
      sellerKybRequired: true,
      buyerKycRequired: false,
      buyerKycThresholdAmount: null,
      defaultCurrency: 'IDR'
    });
    prisma.$transaction.mockImplementation(async (operation) =>
      typeof operation === 'function' ? operation(prisma) : Promise.all(operation)
    );
    prisma.bid.findFirst.mockResolvedValue(null);
    prisma.order.create.mockResolvedValue({ id: orderId });
    prisma.$queryRaw.mockResolvedValue([
      { id: assetId, ownerId: creatorId, categoryId, status: ASSET_STATUSES.ACTIVE }
    ]);
  });

  it('creates forward draft auction from available owned availability', async () => {
    prisma.assetAvailability.findUnique.mockResolvedValue(createAvailability());
    prisma.auction.findFirst.mockResolvedValue(null);
    prisma.auction.create.mockResolvedValue(createAuction());

    const result = await auctionService.create(vendorAuth, createUser(), {
      availabilityId,
      title: 'Secure Document Delivery Auction',
      description: 'Auction for secure document delivery service',
      auctionType: AUCTION_TYPES.FORWARD,
      startAt: new Date('2030-07-02T01:00:00.000Z'),
      endAt: new Date('2030-07-02T03:00:00.000Z'),
      startingPrice: 100000,
      bidStepAmount: 5000,
      currency: 'IDR'
    });

    expect(prisma.auction.findFirst).toHaveBeenCalledWith({
      where: expect.objectContaining({
        availabilityId,
        status: {
          in: expect.any(Array)
        }
      })
    });
    expect(prisma.auction.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          creatorId,
          assetId,
          availabilityId,
          serviceRequestId: null,
          title: 'Secure Document Delivery Auction'
        })
      })
    );
    expect(result.id).toBe(auctionId);
    expect(result.status).toBe(AUCTION_STATUSES.DRAFT);
  });

  it('rejects forward auction when legacy availability currency differs from marketplace currency', async () => {
    prisma.assetAvailability.findUnique.mockResolvedValue(
      createAvailability({
        currency: 'USD'
      })
    );

    await expect(
      auctionService.create(vendorAuth, createUser(), {
        availabilityId,
        title: 'Secure Document Delivery Auction',
        auctionType: AUCTION_TYPES.FORWARD,
        startAt: new Date('2030-07-02T01:00:00.000Z'),
        endAt: new Date('2030-07-02T03:00:00.000Z'),
        startingPrice: 100000,
        currency: 'IDR'
      })
    ).rejects.toMatchObject({
      statusCode: 400,
      message: 'Auction currency must match availability currency'
    });

    expect(prisma.auction.create).not.toHaveBeenCalled();
  });

  it('rejects forward auction creation for an unverified seller when KYB is required', async () => {
    await expect(
      auctionService.create(
        vendorAuth,
        createUser({
          verificationStatus: 'PENDING'
        }),
        {
          availabilityId,
          title: 'Secure Document Delivery Auction',
          auctionType: AUCTION_TYPES.FORWARD,
          startAt: new Date('2030-07-02T01:00:00.000Z'),
          endAt: new Date('2030-07-02T03:00:00.000Z'),
          startingPrice: 100000,
          currency: 'IDR'
        }
      )
    ).rejects.toMatchObject({
      statusCode: 403,
      message: expect.stringContaining('Verifikasi usaha')
    });

    expect(prisma.assetAvailability.findUnique).not.toHaveBeenCalled();
  });

  it('creates reverse draft auction from an open buyer service request', async () => {
    prisma.serviceRequest.findUnique.mockResolvedValue(createServiceRequest());
    prisma.auction.findFirst.mockResolvedValue(null);
    prisma.auction.create.mockResolvedValue(createReverseAuction());

    const result = await auctionService.create(
      buyerAuth,
      createUser({
        id: buyerId,
        roles: [ROLES.BUYER],
        verificationStatus: 'UNVERIFIED'
      }),
      {
        serviceRequestId,
        title: 'Reverse Auction for Document Pickup',
        auctionType: AUCTION_TYPES.REVERSE,
        startAt: new Date('2030-07-02T12:00:00.000Z'),
        endAt: new Date('2030-07-02T20:00:00.000Z'),
        startingPrice: 500000,
        bidStepAmount: 10000,
        currency: 'IDR'
      }
    );

    expect(prisma.auction.findFirst).toHaveBeenCalledWith({
      where: expect.objectContaining({
        serviceRequestId,
        status: {
          in: expect.any(Array)
        }
      })
    });
    expect(prisma.auction.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          creatorId: buyerId,
          assetId: null,
          availabilityId: null,
          serviceRequestId,
          auctionType: AUCTION_TYPES.REVERSE
        })
      })
    );
    expect(result.auctionType).toBe(AUCTION_TYPES.REVERSE);
    expect(result.serviceRequestId).toBe(serviceRequestId);
  });

  it('rejects reverse auction creation at the buyer KYC threshold', async () => {
    marketplaceConfigService.ensureConfig.mockResolvedValue({
      sellerKybRequired: true,
      buyerKycRequired: false,
      buyerKycThresholdAmount: 500000,
      defaultCurrency: 'IDR'
    });
    prisma.serviceRequest.findUnique.mockResolvedValue(createServiceRequest());

    await expect(
      auctionService.create(
        buyerAuth,
        createUser({
          id: buyerId,
          roles: [ROLES.BUYER],
          verificationStatus: 'UNVERIFIED'
        }),
        {
          serviceRequestId,
          title: 'Reverse Auction for Document Pickup',
          auctionType: AUCTION_TYPES.REVERSE,
          startAt: new Date('2030-07-02T12:00:00.000Z'),
          endAt: new Date('2030-07-02T20:00:00.000Z'),
          startingPrice: 500000,
          currency: 'IDR'
        }
      )
    ).rejects.toMatchObject({
      statusCode: 403,
      message: expect.stringContaining('KYC')
    });

    expect(prisma.auction.findFirst).not.toHaveBeenCalled();
    expect(prisma.auction.create).not.toHaveBeenCalled();
  });

  it('rejects reverse auction when service request is not open', async () => {
    prisma.serviceRequest.findUnique.mockResolvedValue(
      createServiceRequest({
        status: SERVICE_REQUEST_STATUSES.DRAFT
      })
    );

    await expect(
      auctionService.create(
        buyerAuth,
        createUser({
          id: buyerId,
          roles: [ROLES.BUYER],
          verificationStatus: 'UNVERIFIED'
        }),
        {
          serviceRequestId,
          title: 'Reverse Auction for Document Pickup',
          auctionType: AUCTION_TYPES.REVERSE,
          startAt: new Date('2030-07-02T12:00:00.000Z'),
          endAt: new Date('2030-07-02T20:00:00.000Z'),
          startingPrice: 500000,
          currency: 'IDR'
        }
      )
    ).rejects.toMatchObject({
      statusCode: 409,
      message: 'Service request must be open before creating a reverse auction'
    });

    expect(prisma.auction.create).not.toHaveBeenCalled();
  });

  it('rejects reverse auction creation when bidding ends after the requested service starts', async () => {
    prisma.serviceRequest.findUnique.mockResolvedValue(createServiceRequest());

    await expect(
      auctionService.create(
        buyerAuth,
        createUser({
          id: buyerId,
          roles: [ROLES.BUYER],
          verificationStatus: 'UNVERIFIED'
        }),
        {
          serviceRequestId,
          title: 'Reverse Auction for Document Pickup',
          auctionType: AUCTION_TYPES.REVERSE,
          startAt: new Date('2030-07-02T12:00:00.000Z'),
          endAt: new Date('2030-07-03T01:00:00.000Z'),
          startingPrice: 500000,
          currency: 'IDR'
        }
      )
    ).rejects.toMatchObject({
      statusCode: 400,
      message: 'Reverse auction must end on or before the service request starts'
    });

    expect(prisma.auction.findFirst).not.toHaveBeenCalled();
    expect(prisma.auction.create).not.toHaveBeenCalled();
  });

  it('rejects updating a reverse auction beyond the requested service start', async () => {
    prisma.auction.findUnique.mockResolvedValue(createReverseAuction());

    await expect(
      auctionService.update(
        auctionId,
        buyerAuth,
        createUser({
          id: buyerId,
          roles: [ROLES.BUYER],
          verificationStatus: 'UNVERIFIED'
        }),
        {
          endAt: new Date('2030-07-03T01:00:00.000Z')
        }
      )
    ).rejects.toMatchObject({
      statusCode: 400,
      message: 'Reverse auction must end on or before the service request starts'
    });

    expect(prisma.auction.update).not.toHaveBeenCalled();
  });

  it('rejects forward auction creation outside the availability window', async () => {
    prisma.assetAvailability.findUnique.mockResolvedValue(createAvailability());

    await expect(
      auctionService.create(vendorAuth, createUser(), {
        availabilityId,
        title: 'Secure Document Delivery Auction',
        auctionType: AUCTION_TYPES.FORWARD,
        startAt: new Date('2030-07-01T23:00:00.000Z'),
        endAt: new Date('2030-07-02T03:00:00.000Z'),
        startingPrice: 100000,
        currency: 'IDR'
      })
    ).rejects.toMatchObject({
      statusCode: 400,
      message: 'Auction schedule must be inside the selected availability window'
    });

    expect(prisma.auction.create).not.toHaveBeenCalled();
  });

  it('rejects duplicate active forward auction for the same availability', async () => {
    prisma.assetAvailability.findUnique.mockResolvedValue(createAvailability());
    prisma.auction.findFirst.mockResolvedValue(createAuction());

    await expect(
      auctionService.create(vendorAuth, createUser(), {
        availabilityId,
        title: 'Secure Document Delivery Auction',
        auctionType: AUCTION_TYPES.FORWARD,
        startAt: new Date('2030-07-02T01:00:00.000Z'),
        endAt: new Date('2030-07-02T03:00:00.000Z'),
        startingPrice: 100000,
        currency: 'IDR'
      })
    ).rejects.toMatchObject({
      statusCode: 409,
      message: 'An active auction already exists for this availability'
    });

    expect(prisma.auction.create).not.toHaveBeenCalled();
  });

  it('filters public auction list to public statuses for non-admin users', async () => {
    prisma.auction.count.mockResolvedValue(1);
    prisma.auction.findMany.mockResolvedValue([
      createAuction({
        status: AUCTION_STATUSES.OPEN
      })
    ]);

    const result = await auctionService.list(
      {
        status: AUCTION_STATUSES.DRAFT,
        page: 1,
        limit: 20
      },
      buyerAuth
    );

    expect(prisma.auction.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          status: {
            in: PUBLIC_AUCTION_STATUSES
          }
        }
      })
    );
    expect(result.items).toHaveLength(1);
  });

  it('filters reverse auction list by service request category and requested attributes', async () => {
    prisma.categoryAttribute.findMany.mockResolvedValue([createCategoryAttribute()]);
    prisma.auction.count.mockResolvedValue(1);
    prisma.auction.findMany.mockResolvedValue([
      createReverseAuction({
        status: AUCTION_STATUSES.OPEN,
        serviceRequest: createServiceRequest({
          categoryId,
          requestedAttributeValues: []
        })
      })
    ]);

    const result = await auctionService.list(
      {
        auctionType: AUCTION_TYPES.REVERSE,
        serviceRequestCategoryId: categoryId,
        requestedAttributeFilters: [
          {
            categoryAttributeId: loadAttributeId,
            min: 20
          }
        ],
        page: 1,
        limit: 20
      },
      vendorAuth
    );

    expect(prisma.categoryAttribute.findMany).toHaveBeenCalledWith({
      where: {
        id: {
          in: [loadAttributeId]
        },
        isActive: true
      },
      include: {
        attributeType: true
      }
    });
    expect(prisma.auction.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          auctionType: AUCTION_TYPES.REVERSE,
          serviceRequest: {
            is: {
              categoryId
            }
          },
          AND: [
            {
              serviceRequest: {
                is: {
                  requestedAttributeValues: {
                    some: {
                      categoryAttributeId: loadAttributeId,
                      normalizedNumber: {
                        gte: 20
                      }
                    }
                  }
                }
              }
            }
          ]
        })
      })
    );
    expect(result.items).toHaveLength(1);
  });

  it('rejects requested attribute filters without service request category', async () => {
    await expect(
      auctionService.list(
        {
          auctionType: AUCTION_TYPES.REVERSE,
          requestedAttributeFilters: [
            {
              categoryAttributeId: loadAttributeId,
              min: 20
            }
          ],
          page: 1,
          limit: 20
        },
        vendorAuth
      )
    ).rejects.toMatchObject({
      statusCode: 400,
      message: 'serviceRequestCategoryId is required when filtering by requested attributes'
    });

    expect(prisma.auction.findMany).not.toHaveBeenCalled();
  });

  it('publishes forward draft auction and reserves availability', async () => {
    prisma.auction.findUnique.mockResolvedValue(createAuction());
    prisma.assetAvailability.updateMany.mockResolvedValue({ count: 1 });
    prisma.auction.update.mockReturnValue(
      createAuction({
        status: AUCTION_STATUSES.SCHEDULED,
        publishedAt: new Date('2026-07-01T01:00:00.000Z')
      })
    );

    const result = await auctionService.publish(auctionId, vendorAuth, createUser());

    expect(prisma.assetAvailability.updateMany).toHaveBeenCalledWith({
      where: {
        id: availabilityId,
        status: AVAILABILITY_STATUSES.AVAILABLE,
        updatedAt: new Date('2026-07-01T00:00:00.000Z')
      },
      data: {
        status: AVAILABILITY_STATUSES.RESERVED
      }
    });
    expect(prisma.auction.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: auctionId
        },
        data: expect.objectContaining({
          status: AUCTION_STATUSES.SCHEDULED,
          publishedAt: expect.any(Date)
        })
      })
    );
    expect(result.status).toBe(AUCTION_STATUSES.SCHEDULED);
  });

  it('publishes reverse draft auction and marks service request on auction', async () => {
    prisma.auction.findUnique.mockResolvedValue(createReverseAuction());
    prisma.serviceRequest.updateMany.mockResolvedValue({ count: 1 });
    prisma.auction.update.mockReturnValue(
      createReverseAuction({
        status: AUCTION_STATUSES.SCHEDULED,
        publishedAt: new Date('2026-07-01T01:00:00.000Z')
      })
    );

    const result = await auctionService.publish(
      auctionId,
      buyerAuth,
      createUser({
        id: buyerId,
        roles: [ROLES.BUYER],
        verificationStatus: 'UNVERIFIED'
      })
    );

    expect(prisma.serviceRequest.updateMany).toHaveBeenCalledWith({
      where: {
        id: serviceRequestId,
        status: SERVICE_REQUEST_STATUSES.OPEN,
        updatedAt: new Date('2026-07-01T00:00:00.000Z')
      },
      data: {
        status: SERVICE_REQUEST_STATUSES.ON_AUCTION
      }
    });
    expect(result.status).toBe(AUCTION_STATUSES.SCHEDULED);
  });

  it('rejects publish when the availability is reserved by another transaction first', async () => {
    prisma.auction.findUnique.mockResolvedValue(createAuction());
    prisma.assetAvailability.updateMany.mockResolvedValue({ count: 0 });

    await expect(auctionService.publish(auctionId, vendorAuth, createUser())).rejects.toMatchObject({
      statusCode: 409,
      message: 'Availability must be available before publishing an auction'
    });

    expect(prisma.auction.update).not.toHaveBeenCalled();
  });

  it('rejects publish when the draft changes before its row lock is acquired', async () => {
    prisma.auction.findUnique.mockResolvedValueOnce(createAuction()).mockResolvedValueOnce(
      createAuction({
        updatedAt: new Date('2026-07-01T00:01:00.000Z')
      })
    );

    await expect(auctionService.publish(auctionId, vendorAuth, createUser())).rejects.toMatchObject({
      statusCode: 409,
      message: 'Auction changed while publishing. Please retry'
    });

    expect(prisma.assetAvailability.updateMany).not.toHaveBeenCalled();
    expect(prisma.auction.update).not.toHaveBeenCalled();
  });

  it('rejects publishing a reverse auction when its service request now starts before bidding ends', async () => {
    prisma.auction.findUnique.mockResolvedValue(
      createReverseAuction({
        endAt: new Date('2030-07-03T01:00:00.000Z')
      })
    );

    await expect(
      auctionService.publish(
        auctionId,
        buyerAuth,
        createUser({
          id: buyerId,
          roles: [ROLES.BUYER],
          verificationStatus: 'UNVERIFIED'
        })
      )
    ).rejects.toMatchObject({
      statusCode: 400,
      message: 'Reverse auction must end on or before the service request starts'
    });

    expect(prisma.serviceRequest.updateMany).not.toHaveBeenCalled();
    expect(prisma.auction.update).not.toHaveBeenCalled();
  });

  it('rejects publishing a reverse auction at the buyer KYC threshold', async () => {
    marketplaceConfigService.ensureConfig.mockResolvedValue({
      sellerKybRequired: true,
      buyerKycRequired: false,
      buyerKycThresholdAmount: 500000,
      defaultCurrency: 'IDR'
    });
    prisma.auction.findUnique.mockResolvedValue(createReverseAuction());

    await expect(
      auctionService.publish(
        auctionId,
        buyerAuth,
        createUser({
          id: buyerId,
          roles: [ROLES.BUYER],
          verificationStatus: 'PENDING'
        })
      )
    ).rejects.toMatchObject({
      statusCode: 403,
      message: expect.stringContaining('KYC')
    });

    expect(prisma.serviceRequest.updateMany).not.toHaveBeenCalled();
    expect(prisma.auction.update).not.toHaveBeenCalled();
  });

  it('cancels scheduled forward auction and releases availability', async () => {
    prisma.auction.findUnique.mockResolvedValue(
      createAuction({
        status: AUCTION_STATUSES.SCHEDULED
      })
    );
    prisma.assetAvailability.updateMany.mockResolvedValue({ count: 1 });
    prisma.auction.update.mockReturnValue(
      createAuction({
        status: AUCTION_STATUSES.CANCELLED,
        cancelledAt: new Date('2026-07-01T01:00:00.000Z')
      })
    );

    const result = await auctionService.cancel(auctionId, vendorAuth);

    expect(prisma.assetAvailability.updateMany).toHaveBeenCalledWith({
      where: {
        id: availabilityId,
        status: AVAILABILITY_STATUSES.RESERVED
      },
      data: {
        status: AVAILABILITY_STATUSES.AVAILABLE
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
    expect(result.status).toBe(AUCTION_STATUSES.CANCELLED);
  });

  it('cancels scheduled reverse auction and reopens service request', async () => {
    prisma.auction.findUnique.mockResolvedValue(
      createReverseAuction({
        status: AUCTION_STATUSES.SCHEDULED,
        serviceRequest: createServiceRequest({
          status: SERVICE_REQUEST_STATUSES.ON_AUCTION
        })
      })
    );
    prisma.serviceRequest.updateMany.mockResolvedValue({ count: 1 });
    prisma.auction.update.mockReturnValue(
      createReverseAuction({
        status: AUCTION_STATUSES.CANCELLED,
        cancelledAt: new Date('2026-07-01T01:00:00.000Z')
      })
    );

    const result = await auctionService.cancel(auctionId, buyerAuth);

    expect(prisma.serviceRequest.updateMany).toHaveBeenCalledWith({
      where: {
        id: serviceRequestId,
        status: SERVICE_REQUEST_STATUSES.ON_AUCTION
      },
      data: {
        status: SERVICE_REQUEST_STATUSES.OPEN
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
    expect(result.status).toBe(AUCTION_STATUSES.CANCELLED);
  });

  it('closes forward auction with winning bid and creates pending order', async () => {
    prisma.auction.findUnique.mockResolvedValue(
      createAuction({
        status: AUCTION_STATUSES.OPEN
      })
    );
    prisma.bid.findFirst.mockResolvedValue(createBid());
    prisma.bid.updateMany.mockReturnValue({ count: 1 });
    prisma.bid.update.mockReturnValue(
      createBid({
        status: BID_STATUSES.WINNING
      })
    );
    prisma.order.create.mockReturnValue({
      id: orderId
    });
    prisma.notification.create.mockResolvedValue({});
    prisma.auction.update.mockResolvedValue(
      createAuction({
        status: AUCTION_STATUSES.CLOSED,
        closedAt: new Date('2026-07-01T01:00:00.000Z')
      })
    );

    const result = await auctionService.close(auctionId, adminAuth);

    expect(prisma.bid.findFirst).toHaveBeenCalledWith({
      where: {
        auctionId,
        status: BID_STATUSES.ACTIVE
      },
      include: {
        asset: expect.objectContaining({
          include: expect.any(Object)
        })
      },
      orderBy: {
        amount: 'desc'
      }
    });
    expect(prisma.bid.updateMany).toHaveBeenCalledWith({
      where: {
        auctionId,
        status: BID_STATUSES.ACTIVE,
        id: {
          not: bidId
        }
      },
      data: {
        status: BID_STATUSES.REJECTED
      }
    });
    expect(prisma.bid.update).toHaveBeenCalledWith({
      where: {
        id: bidId
      },
      data: {
        status: BID_STATUSES.WINNING
      }
    });
    expect(prisma.order.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        orderType: ORDER_TYPES.FORWARD_AUCTION,
        auctionId,
        winningBidId: bidId,
        buyerId,
        vendorId: creatorId,
        assetId,
        availabilityId,
        serviceRequestId: null,
        amount: 150000,
        currency: 'IDR',
        specificationSnapshot: expect.objectContaining({
          version: 1,
          listing: expect.objectContaining({
            id: assetId,
            attributes: []
          }),
          request: null,
          availability: expect.objectContaining({
            id: availabilityId
          })
        }),
        paymentExpiresAt: expect.any(Date),
        timeline: {
          create: expect.objectContaining({
            actorId: adminId
          })
        }
      })
    });
    expect(result.status).toBe(AUCTION_STATUSES.CLOSED);
    expect(prisma.notification.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        userId: buyerId,
        type: 'AUCTION_WINNER_SELECTED',
        referenceId: orderId
      })
    });
  });

  it('releases forward availability when auction closes without a winning bid', async () => {
    prisma.auction.findUnique.mockResolvedValue(
      createAuction({
        status: AUCTION_STATUSES.OPEN,
        availability: createAvailability({
          status: AVAILABILITY_STATUSES.RESERVED,
          asset: undefined
        })
      })
    );
    prisma.assetAvailability.updateMany.mockResolvedValue({ count: 1 });
    prisma.notification.create.mockResolvedValue({});
    prisma.auction.update.mockResolvedValue(
      createAuction({
        status: AUCTION_STATUSES.CLOSED,
        closedAt: new Date('2026-07-01T01:00:00.000Z')
      })
    );

    const result = await auctionService.close(auctionId, adminAuth);

    expect(prisma.assetAvailability.updateMany).toHaveBeenCalledWith({
      where: {
        id: availabilityId,
        status: AVAILABILITY_STATUSES.RESERVED
      },
      data: {
        status: AVAILABILITY_STATUSES.AVAILABLE
      }
    });
    expect(prisma.order.create).not.toHaveBeenCalled();
    expect(result.status).toBe(AUCTION_STATUSES.CLOSED);
  });

  it('allows admin to close reverse auction and closes service request', async () => {
    prisma.auction.findUnique.mockResolvedValue(
      createReverseAuction({
        status: AUCTION_STATUSES.OPEN,
        serviceRequest: createServiceRequest({
          status: SERVICE_REQUEST_STATUSES.ON_AUCTION
        })
      })
    );
    prisma.serviceRequest.updateMany.mockResolvedValue({ count: 1 });
    prisma.notification.create.mockResolvedValue({});
    prisma.auction.update.mockResolvedValue(
      createReverseAuction({
        status: AUCTION_STATUSES.CLOSED,
        closedAt: new Date('2026-07-01T01:00:00.000Z')
      })
    );

    const result = await auctionService.close(auctionId, adminAuth);

    expect(prisma.serviceRequest.updateMany).toHaveBeenCalledWith({
      where: {
        id: serviceRequestId,
        status: SERVICE_REQUEST_STATUSES.ON_AUCTION
      },
      data: {
        status: SERVICE_REQUEST_STATUSES.CLOSED,
        closedAt: expect.any(Date)
      }
    });
    expect(prisma.auction.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: auctionId
        },
        data: expect.objectContaining({
          status: AUCTION_STATUSES.CLOSED,
          closedAt: expect.any(Date)
        })
      })
    );
    expect(result.status).toBe(AUCTION_STATUSES.CLOSED);
    expect(prisma.notification.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        userId: buyerId,
        type: 'AUCTION_CLOSED',
        referenceId: auctionId
      })
    });
  });

  it('requires explicit winner selection when a reverse auction has active bids', async () => {
    prisma.auction.findUnique.mockResolvedValue(createReverseAuction({ status: AUCTION_STATUSES.OPEN }));
    prisma.bid.findFirst.mockResolvedValue(createBid({ bidderId: creatorId, assetId }));

    await expect(auctionService.close(auctionId, adminAuth)).rejects.toMatchObject({
      statusCode: 409,
      message: 'Reverse auction winner must be selected explicitly'
    });
    expect(prisma.order.create).not.toHaveBeenCalled();
  });

  it('lets the buyer select a reverse auction bid and atomically locks the proposed asset schedule', async () => {
    const openAuction = createReverseAuction({
      status: AUCTION_STATUSES.OPEN,
      serviceRequest: createServiceRequest({
        status: SERVICE_REQUEST_STATUSES.ON_AUCTION
      })
    });
    const winningBid = createBid({
      bidderId: creatorId,
      assetId,
      asset: createAsset({ categoryId }),
      amount: 430000,
      currency: 'IDR'
    });
    const createdOrder = {
      id: orderId,
      orderType: ORDER_TYPES.REVERSE_AUCTION,
      winningBidId: bidId,
      buyerId,
      vendorId: creatorId,
      assetId,
      availabilityId,
      serviceRequestId,
      amount: 430000,
      currency: 'IDR',
      status: 'PENDING_PAYMENT',
      createdAt: new Date('2026-07-01T01:00:00.000Z')
    };
    const closedAuction = createReverseAuction({
      status: AUCTION_STATUSES.CLOSED,
      closedAt: new Date('2026-07-01T01:00:00.000Z'),
      order: createdOrder
    });

    prisma.auction.findUnique.mockResolvedValueOnce(openAuction).mockResolvedValueOnce(closedAuction);
    prisma.bid.findUnique.mockResolvedValue(winningBid);
    const matchingAvailability = createAvailability({
      startAt: new Date('2030-07-02T23:00:00.000Z'),
      endAt: new Date('2030-07-03T07:00:00.000Z')
    });
    prisma.assetAvailability.findFirst.mockResolvedValue(matchingAvailability);
    prisma.assetAvailability.updateMany.mockResolvedValue({ count: 1 });
    prisma.assetAvailability.create.mockResolvedValue({});
    prisma.auction.updateMany.mockResolvedValue({ count: 1 });
    prisma.serviceRequest.updateMany.mockResolvedValue({ count: 1 });
    prisma.bid.updateMany.mockReturnValue({ count: 0 });
    prisma.bid.update.mockReturnValue({ ...winningBid, status: BID_STATUSES.WINNING });
    prisma.order.create.mockReturnValue(createdOrder);
    prisma.notification.create.mockResolvedValue({});
    prisma.bid.findMany.mockResolvedValue([{ bidderId: losingSellerId }]);

    const result = await auctionService.selectWinner(auctionId, buyerAuth, bidId);

    expect(prisma.order.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        orderType: ORDER_TYPES.REVERSE_AUCTION,
        auctionId,
        winningBidId: bidId,
        buyerId,
        vendorId: creatorId,
        assetId,
        availabilityId,
        serviceRequestId,
        bookingStartAt: new Date('2030-07-03T00:00:00.000Z'),
        bookingEndAt: new Date('2030-07-03T06:00:00.000Z'),
        unitPriceAmount: 430000,
        durationUnit: 'auction',
        billableUnits: 1,
        amount: 430000,
        currency: 'IDR',
        specificationSnapshot: expect.objectContaining({
          version: 1,
          listing: expect.objectContaining({
            id: assetId
          }),
          request: expect.objectContaining({
            id: serviceRequestId,
            title: 'Daily Document Pickup Request',
            attributes: []
          }),
          availability: expect.objectContaining({
            id: availabilityId
          })
        }),
        paymentExpiresAt: expect.any(Date)
      })
    });
    expect(prisma.assetAvailability.updateMany).toHaveBeenCalledWith({
      where: {
        id: availabilityId,
        status: AVAILABILITY_STATUSES.AVAILABLE,
        updatedAt: new Date('2026-07-01T00:00:00.000Z')
      },
      data: {
        status: AVAILABILITY_STATUSES.RESERVED,
        startAt: new Date('2030-07-03T00:00:00.000Z'),
        endAt: new Date('2030-07-03T06:00:00.000Z')
      }
    });
    expect(prisma.assetAvailability.create).toHaveBeenCalledTimes(2);
    expect(prisma.serviceRequest.updateMany).toHaveBeenCalledWith({
      where: {
        id: serviceRequestId,
        status: SERVICE_REQUEST_STATUSES.ON_AUCTION,
        updatedAt: new Date('2026-07-01T00:00:00.000Z')
      },
      data: {
        status: SERVICE_REQUEST_STATUSES.CLOSED,
        closedAt: expect.any(Date)
      }
    });
    expect(prisma.notification.create).toHaveBeenCalledTimes(3);
    expect(prisma.bid.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { auctionId, bidderId: { not: creatorId } }
      })
    );
    expect(prisma.notification.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        userId: losingSellerId,
        type: 'AUCTION_CLOSED',
        title: 'Penawaran tidak dipilih',
        referenceId: auctionId
      })
    });
    expect(prisma.notification.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        userId: buyerId,
        type: 'AUCTION_WINNER_SELECTED',
        referenceId: orderId,
        outboxEvent: {
          create: {}
        }
      })
    });
    expect(prisma.notification.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        userId: creatorId,
        type: 'AUCTION_WINNER_SELECTED',
        referenceId: orderId,
        outboxEvent: {
          create: {}
        }
      })
    });
    expect(result.status).toBe(AUCTION_STATUSES.CLOSED);
  });

  it('rejects winner selection when the service request changes during the transaction', async () => {
    const openAuction = createReverseAuction({
      status: AUCTION_STATUSES.OPEN,
      serviceRequest: createServiceRequest({
        status: SERVICE_REQUEST_STATUSES.ON_AUCTION
      })
    });
    const winningBid = createBid({
      bidderId: creatorId,
      assetId,
      asset: createAsset({ categoryId }),
      amount: 430000
    });

    prisma.auction.findUnique.mockResolvedValue(openAuction);
    prisma.bid.findUnique.mockResolvedValue(winningBid);
    prisma.assetAvailability.findFirst.mockResolvedValue(
      createAvailability({
        startAt: new Date('2030-07-02T23:00:00.000Z'),
        endAt: new Date('2030-07-03T07:00:00.000Z')
      })
    );
    prisma.assetAvailability.updateMany.mockResolvedValue({ count: 1 });
    prisma.assetAvailability.create.mockResolvedValue({});
    prisma.auction.updateMany.mockResolvedValue({ count: 1 });
    prisma.serviceRequest.updateMany.mockResolvedValue({ count: 0 });

    await expect(auctionService.selectWinner(auctionId, buyerAuth, bidId)).rejects.toMatchObject({
      statusCode: 409,
      message: 'Service request is no longer available for winner selection'
    });

    expect(prisma.bid.update).not.toHaveBeenCalled();
    expect(prisma.order.create).not.toHaveBeenCalled();
    expect(prisma.notification.create).not.toHaveBeenCalled();
  });

  it('reports that a reverse auction winner was already selected after the row lock is acquired', async () => {
    prisma.auction.findUnique.mockResolvedValue(
      createReverseAuction({
        status: AUCTION_STATUSES.CLOSED,
        orders: [
          {
            id: '99999999-9999-4999-8999-999999999999'
          }
        ]
      })
    );

    await expect(auctionService.selectWinner(auctionId, buyerAuth, bidId)).rejects.toMatchObject({
      statusCode: 409,
      message: 'Auction winner has already been selected'
    });

    expect(prisma.bid.findUnique).not.toHaveBeenCalled();
  });

  it('blocks forward auctions on multi-unit/pooled/buffered listings and enforces reservePrice on close', async () => {
    prisma.assetAvailability.findUnique.mockResolvedValue(
      createAvailability({ asset: createAsset({ totalQuantity: 3 }) })
    );
    await expect(
      auctionService.create(vendorAuth, createUser(), {
        availabilityId,
        title: 'Multi-unit Forward',
        auctionType: AUCTION_TYPES.FORWARD,
        startAt: new Date('2030-07-02T01:00:00.000Z'),
        endAt: new Date('2030-07-02T03:00:00.000Z'),
        startingPrice: 100000,
        currency: 'IDR'
      })
    ).rejects.toMatchObject({ statusCode: 409 });

    prisma.auction.findUnique.mockResolvedValue(
      createAuction({
        status: AUCTION_STATUSES.OPEN,
        reservePrice: 500000
      })
    );
    prisma.bid.findFirst.mockResolvedValue(createBid({ amount: 300000 }));
    prisma.bid.updateMany.mockResolvedValue({ count: 1 });
    prisma.assetAvailability.updateMany.mockResolvedValue({ count: 1 });
    prisma.auction.update.mockResolvedValue(createAuction({ status: AUCTION_STATUSES.CLOSED }));

    const closed = await auctionService.close(auctionId, adminAuth);
    expect(closed.status).toBe(AUCTION_STATUSES.CLOSED);
    expect(prisma.order.create).not.toHaveBeenCalled();
    expect(prisma.assetAvailability.updateMany).toHaveBeenCalled();
  });

  it('enforces serviceRequest.maxBudget on reverse auction creation and single-seller award', async () => {
    prisma.serviceRequest.findUnique.mockResolvedValue(createServiceRequest({ maxBudget: 500000 }));
    await expect(
      auctionService.create(buyerAuth, createUser({ id: buyerId, roles: [ROLES.BUYER] }), {
        serviceRequestId,
        title: 'Over-budget Reverse',
        auctionType: AUCTION_TYPES.REVERSE,
        startAt: new Date('2030-07-02T01:00:00.000Z'),
        endAt: new Date('2030-07-02T03:00:00.000Z'),
        startingPrice: 700000,
        currency: 'IDR'
      })
    ).rejects.toMatchObject({ statusCode: 400 });

    const openAuction = createReverseAuction({
      status: AUCTION_STATUSES.OPEN,
      serviceRequest: createServiceRequest({ status: SERVICE_REQUEST_STATUSES.ON_AUCTION, maxBudget: 500000 })
    });
    prisma.auction.findUnique.mockResolvedValue(openAuction);
    prisma.bid.findUnique.mockResolvedValue(
      createBid({ bidderId: creatorId, assetId, asset: createAsset({ categoryId }), amount: 600000 })
    );
    await expect(auctionService.selectWinner(auctionId, buyerAuth, bidId)).rejects.toMatchObject({
      statusCode: 409,
      message: expect.stringContaining('anggaran maksimal')
    });
  });

  it('exposes all of a Seller own shares in myOrders and orderGroup.orders during serialization', () => {
    const { serializeAuction } = require('../auction.serializer');
    const serialized = serializeAuction(
      createReverseAuction({
        status: AUCTION_STATUSES.CLOSED,
        orderGroup: {
          id: 'group-1',
          status: 'PENDING_PAYMENT',
          buyerId,
          totalAmount: 300000,
          currency: 'IDR',
          paymentExpiresAt: new Date()
        },
        orders: [
          {
            id: 'order-2',
            orderType: ORDER_TYPES.REVERSE_AUCTION,
            orderGroupId: 'group-1',
            winningBidId: 'bid-2',
            buyerId,
            vendorId: creatorId,
            amount: 200000,
            depositAmount: 0,
            quantity: 1,
            currency: 'IDR',
            status: 'PENDING_PAYMENT',
            createdAt: new Date('2026-07-01T00:02:00.000Z')
          },
          {
            id: 'order-1',
            orderType: ORDER_TYPES.REVERSE_AUCTION,
            orderGroupId: 'group-1',
            winningBidId: 'bid-1',
            buyerId,
            vendorId: creatorId,
            amount: 100000,
            depositAmount: 0,
            quantity: 1,
            currency: 'IDR',
            status: 'PENDING_PAYMENT',
            createdAt: new Date('2026-07-01T00:01:00.000Z')
          },
          {
            id: 'order-other',
            orderType: ORDER_TYPES.REVERSE_AUCTION,
            orderGroupId: 'group-1',
            winningBidId: 'bid-3',
            buyerId,
            vendorId: losingSellerId,
            amount: 999000,
            depositAmount: 0,
            quantity: 1,
            currency: 'IDR',
            status: 'PENDING_PAYMENT',
            createdAt: new Date('2026-07-01T00:00:00.000Z')
          }
        ]
      }),
      vendorAuth
    );
    expect(serialized.myOrders.map((o) => o.id)).toEqual(['order-1', 'order-2']);
    expect(serialized.orderGroup.orders.map((o) => o.id)).toEqual(['order-1', 'order-2']);
  });
});
