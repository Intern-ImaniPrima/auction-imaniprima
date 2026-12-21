jest.mock('../../../config/prisma', () => ({
  inventoryMaintenance: { findFirst: jest.fn().mockResolvedValue(null) },
  $queryRaw: jest.fn(),
  $transaction: jest.fn(),
  auction: {
    findUnique: jest.fn()
  },
  asset: {
    findUnique: jest.fn()
  },
  assetAvailability: {
    findFirst: jest.fn(),
    findMany: jest.fn()
  },
  bid: {
    count: jest.fn(),
    create: jest.fn(),
    findFirst: jest.fn(),
    findMany: jest.fn(),
    findUnique: jest.fn(),
    groupBy: jest.fn(),
    update: jest.fn(),
    updateMany: jest.fn()
  },
  notification: {
    create: jest.fn()
  }
}));

jest.mock('../../marketplace-config/marketplace-config.service', () => ({
  ensureConfig: jest.fn()
}));

const prisma = require('../../../config/prisma');
const { AUCTION_STATUSES, AUCTION_TYPES } = require('../../../constants/auctions');
const { BID_STATUSES } = require('../../../constants/bids');
const ROLES = require('../../../constants/roles');
const marketplaceConfigService = require('../../marketplace-config/marketplace-config.service');
const bidService = require('../bid.service');

const auctionCreatorId = '11111111-1111-4111-8111-111111111111';
const buyerId = '22222222-2222-4222-8222-222222222222';
const vendorBidderId = '33333333-3333-4333-8333-333333333333';
const auctionId = '44444444-4444-4444-8444-444444444444';
const bidId = '55555555-5555-4555-8555-555555555555';
const serviceRequestId = '66666666-6666-4666-8666-666666666666';
const categoryId = '99999999-9999-4999-8999-999999999991';
const assetId = '77777777-7777-4777-8777-777777777777';
const capacityAttributeId = '99999999-9999-4999-8999-999999999992';
const areaAttributeId = '99999999-9999-4999-8999-999999999993';

const buyerAuth = {
  userId: buyerId,
  roles: [ROLES.BUYER]
};

const vendorBidderAuth = {
  userId: vendorBidderId,
  roles: [ROLES.VENDOR]
};

const auctionCreatorAuth = {
  userId: auctionCreatorId,
  roles: [ROLES.VENDOR]
};

function openStartAt() {
  return new Date(Date.now() - 60 * 60 * 1000);
}

function openEndAt() {
  return new Date(Date.now() + 60 * 60 * 1000);
}

function createUser(overrides = {}) {
  return {
    id: buyerId,
    roles: [ROLES.BUYER],
    verificationStatus: 'UNVERIFIED',
    ...overrides
  };
}

function createAuction(overrides = {}) {
  return {
    id: auctionId,
    creatorId: auctionCreatorId,
    assetId: '77777777-7777-4777-8777-777777777777',
    availabilityId: '88888888-8888-4888-8888-888888888888',
    serviceRequestId: null,
    title: 'Secure Document Delivery Auction',
    auctionType: AUCTION_TYPES.FORWARD,
    status: AUCTION_STATUSES.OPEN,
    startAt: openStartAt(),
    endAt: openEndAt(),
    startingPrice: 100000,
    bidStepAmount: 5000,
    currency: 'IDR',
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
    serviceRequest: {
      id: serviceRequestId,
      categoryId,
      startAt: new Date(Date.now() + 2 * 3600000),
      endAt: new Date(Date.now() + 3 * 3600000),
      requestedAttributeValues: []
    },
    startingPrice: 500000,
    bidStepAmount: 10000,
    ...overrides
  });
}

function createRequestedAttributeValue(overrides = {}) {
  return {
    id: '99999999-9999-4999-8999-999999999994',
    serviceRequestId,
    categoryAttributeId: capacityAttributeId,
    value: 20,
    normalizedText: null,
    normalizedNumber: 20,
    normalizedBoolean: null,
    categoryAttribute: {
      id: capacityAttributeId,
      categoryId,
      label: 'Daily Document Capacity',
      attributeType: {
        valueType: 'NUMBER'
      }
    },
    ...overrides
  };
}

function createCategorizedReverseAuction(overrides = {}) {
  return createReverseAuction({
    serviceRequest: {
      id: serviceRequestId,
      categoryId,
      startAt: new Date(Date.now() + 2 * 3600000),
      endAt: new Date(Date.now() + 3 * 3600000),
      requestedAttributeValues: [
        createRequestedAttributeValue(),
        createRequestedAttributeValue({
          id: '99999999-9999-4999-8999-999999999995',
          categoryAttributeId: areaAttributeId,
          value: 'DKI Jakarta',
          normalizedText: 'DKI Jakarta',
          normalizedNumber: null,
          categoryAttribute: {
            id: areaAttributeId,
            categoryId,
            label: 'Service Area',
            attributeType: {
              valueType: 'LOCATION'
            }
          }
        })
      ]
    },
    ...overrides
  });
}

function createAsset(overrides = {}) {
  return {
    id: assetId,
    ownerId: vendorBidderId,
    categoryId,
    name: 'Vendor 2 Priority Courier',
    assetType: 'COURIER_SERVICE',
    status: 'ACTIVE',
    baseLocation: 'Jakarta Pusat',
    serviceArea: 'DKI Jakarta',
    attributeValues: [
      {
        id: '99999999-9999-4999-8999-999999999996',
        assetId,
        categoryAttributeId: capacityAttributeId,
        value: 25,
        normalizedText: null,
        normalizedNumber: 25,
        normalizedBoolean: null
      },
      {
        id: '99999999-9999-4999-8999-999999999997',
        assetId,
        categoryAttributeId: areaAttributeId,
        value: 'DKI Jakarta',
        normalizedText: 'DKI Jakarta',
        normalizedNumber: null,
        normalizedBoolean: null
      }
    ],
    ...overrides
  };
}

function createBid(overrides = {}) {
  return {
    id: bidId,
    auctionId,
    bidderId: buyerId,
    assetId: null,
    amount: 100000,
    currency: 'IDR',
    status: BID_STATUSES.ACTIVE,
    notes: null,
    submittedAt: new Date('2026-07-01T00:00:00.000Z'),
    withdrawnAt: null,
    createdAt: new Date('2026-07-01T00:00:00.000Z'),
    updatedAt: new Date('2026-07-01T00:00:00.000Z'),
    bidder: {
      id: buyerId,
      name: 'Buyer User',
      email: 'buyer@example.com',
      verificationStatus: 'UNVERIFIED'
    },
    auction: createAuction(),
    asset: null,
    ...overrides
  };
}

describe('Bid service', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    // No previous active offer from this Seller unless a test says otherwise.
    prisma.bid.findMany.mockResolvedValue([]);
    prisma.bid.updateMany.mockResolvedValue({ count: 0 });
    marketplaceConfigService.ensureConfig.mockResolvedValue({
      sellerKybRequired: true,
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
    prisma.assetAvailability.findFirst.mockResolvedValue(null);
    prisma.assetAvailability.findMany.mockResolvedValue([]);
    prisma.bid.findFirst.mockResolvedValue(null);
    prisma.bid.create.mockResolvedValue(createBid());
    prisma.$queryRaw.mockResolvedValue([{ id: categoryId, status: 'ACTIVE' }]);
    prisma.asset.findUnique.mockResolvedValue(createAsset());
  });

  it('creates a forward bid from a buyer when amount reaches starting price', async () => {
    prisma.auction.findUnique.mockResolvedValue(createAuction());
    prisma.bid.findFirst.mockResolvedValue(null);
    prisma.bid.create.mockResolvedValue(createBid());
    prisma.notification.create.mockResolvedValue({});

    const result = await bidService.create(buyerAuth, createUser(), {
      auctionId,
      amount: 100000,
      currency: 'IDR'
    });

    expect(prisma.bid.findFirst).toHaveBeenCalledWith({
      where: {
        auctionId,
        status: BID_STATUSES.ACTIVE
      },
      orderBy: {
        amount: 'desc'
      }
    });
    expect(prisma.bid.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          auctionId,
          bidderId: buyerId,
          amount: 100000,
          currency: 'IDR'
        })
      })
    );
    expect(result.amount).toBe(100000);
    expect(prisma.notification.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        userId: auctionCreatorId,
        type: 'BID_SUBMITTED',
        referenceId: auctionId
      })
    });
    expect(prisma.notification.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        userId: buyerId,
        type: 'BID_SUBMITTED',
        referenceType: 'AUCTION',
        referenceId: auctionId
      })
    });
  });

  it('inherits auction currency when the bid omits currency', async () => {
    prisma.auction.findUnique.mockResolvedValue(createAuction());
    prisma.bid.findFirst.mockResolvedValue(null);
    prisma.bid.create.mockResolvedValue(createBid());
    prisma.notification.create.mockResolvedValue({});

    await bidService.create(buyerAuth, createUser(), {
      auctionId,
      amount: 100000
    });

    expect(prisma.bid.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          currency: 'IDR'
        })
      })
    );
  });

  it('rejects a forward bid when an unverified buyer reaches the KYC threshold', async () => {
    marketplaceConfigService.ensureConfig.mockResolvedValue({
      sellerKybRequired: true,
      buyerKycRequired: false,
      buyerKycThresholdAmount: 100000,
      defaultCurrency: 'IDR'
    });
    prisma.auction.findUnique.mockResolvedValue(createAuction());

    await expect(
      bidService.create(
        buyerAuth,
        createUser({
          verificationStatus: 'UNVERIFIED'
        }),
        {
          auctionId,
          amount: 100000,
          currency: 'IDR'
        }
      )
    ).rejects.toMatchObject({
      statusCode: 403,
      message: expect.stringContaining('KYC')
    });

    expect(prisma.bid.findFirst).not.toHaveBeenCalled();
    expect(prisma.bid.create).not.toHaveBeenCalled();
  });

  it('rejects forward bid that does not beat the current best amount plus step', async () => {
    prisma.auction.findUnique.mockResolvedValue(createAuction());
    prisma.bid.findFirst.mockResolvedValue(
      createBid({
        amount: 120000
      })
    );

    await expect(
      bidService.create(buyerAuth, createUser(), {
        auctionId,
        amount: 124999,
        currency: 'IDR'
      })
    ).rejects.toMatchObject({
      statusCode: 409,
      message: 'Forward bid must be at least 125000.00'
    });

    expect(prisma.bid.create).not.toHaveBeenCalled();
  });

  it('creates a reverse bid from a verified vendor when amount is below ceiling', async () => {
    prisma.auction.findUnique.mockResolvedValue(createReverseAuction());
    prisma.bid.findFirst.mockResolvedValue(null);
    prisma.bid.create.mockResolvedValue(
      createBid({
        bidderId: vendorBidderId,
        amount: 480000,
        auction: createReverseAuction(),
        bidder: {
          id: vendorBidderId,
          name: 'Vendor Bidder',
          email: 'vendor@example.com',
          verificationStatus: 'VERIFIED'
        }
      })
    );
    prisma.notification.create.mockResolvedValue({});

    const result = await bidService.create(
      vendorBidderAuth,
      createUser({
        id: vendorBidderId,
        roles: [ROLES.VENDOR],
        verificationStatus: 'VERIFIED'
      }),
      {
        auctionId,
        assetId,
        amount: 480000,
        currency: 'IDR'
      }
    );

    expect(prisma.bid.findFirst).toHaveBeenCalledWith({
      where: {
        auctionId,
        status: BID_STATUSES.ACTIVE
      },
      orderBy: {
        amount: 'asc'
      }
    });
    expect(result.amount).toBe(480000);
    expect(result.revisedBidIds).toEqual([]);
    expect(prisma.bid.updateMany).not.toHaveBeenCalled();
  });

  it('revises the Seller offer for the same listing: the previous active offer is withdrawn in the same transaction', async () => {
    prisma.auction.findUnique.mockResolvedValue(createReverseAuction());
    prisma.bid.findFirst.mockResolvedValue(null);
    prisma.bid.findMany.mockResolvedValue([{ id: 'previous-offer' }]);
    prisma.bid.updateMany.mockResolvedValue({ count: 1 });
    prisma.bid.create.mockResolvedValue(
      createBid({ bidderId: vendorBidderId, amount: 450000, auction: createReverseAuction() })
    );

    const result = await bidService.create(
      vendorBidderAuth,
      createUser({ id: vendorBidderId, roles: [ROLES.VENDOR], verificationStatus: 'VERIFIED' }),
      { auctionId, assetId, amount: 450000, currency: 'IDR' }
    );

    expect(prisma.bid.findMany).toHaveBeenCalledWith({
      where: { auctionId, bidderId: vendorBidderId, assetId, status: BID_STATUSES.ACTIVE },
      select: { id: true }
    });
    expect(prisma.bid.updateMany).toHaveBeenCalledWith({
      where: { id: { in: ['previous-offer'] } },
      data: { status: BID_STATUSES.WITHDRAWN, withdrawnAt: expect.any(Date) }
    });
    expect(prisma.bid.updateMany.mock.invocationCallOrder[0]).toBeLessThan(
      prisma.bid.create.mock.invocationCallOrder[0]
    );
    expect(result.revisedBidIds).toEqual(['previous-offer']);
  });

  it('keeps the previous offer when the revised offer cannot be created', async () => {
    prisma.auction.findUnique.mockResolvedValue(createReverseAuction());
    prisma.bid.findFirst.mockResolvedValue(null);

    await expect(
      bidService.create(
        vendorBidderAuth,
        createUser({ id: vendorBidderId, roles: [ROLES.VENDOR], verificationStatus: 'VERIFIED' }),
        { auctionId, assetId, amount: 999999999, currency: 'IDR' }
      )
    ).rejects.toMatchObject({ statusCode: 409 });
    expect(prisma.bid.updateMany).not.toHaveBeenCalled();
  });

  it('rejects a reverse bid from an unverified seller when KYB is required', async () => {
    prisma.auction.findUnique.mockResolvedValue(createReverseAuction());

    await expect(
      bidService.create(
        vendorBidderAuth,
        createUser({
          id: vendorBidderId,
          roles: [ROLES.VENDOR],
          verificationStatus: 'PENDING'
        }),
        {
          auctionId,
          amount: 480000,
          currency: 'IDR'
        }
      )
    ).rejects.toMatchObject({
      statusCode: 403,
      message: expect.stringContaining('Verifikasi usaha')
    });

    expect(prisma.bid.create).not.toHaveBeenCalled();
  });

  it('creates a categorized reverse bid with a compatible vendor asset', async () => {
    prisma.auction.findUnique.mockResolvedValue(createCategorizedReverseAuction());
    prisma.asset.findUnique.mockResolvedValue(createAsset());
    prisma.bid.findFirst.mockResolvedValue(null);
    prisma.bid.create.mockResolvedValue(
      createBid({
        bidderId: vendorBidderId,
        assetId,
        amount: 480000,
        auction: createCategorizedReverseAuction(),
        asset: createAsset(),
        bidder: {
          id: vendorBidderId,
          name: 'Vendor Bidder',
          email: 'vendor@example.com',
          verificationStatus: 'VERIFIED'
        }
      })
    );
    prisma.notification.create.mockResolvedValue({});

    const result = await bidService.create(
      vendorBidderAuth,
      createUser({
        id: vendorBidderId,
        roles: [ROLES.VENDOR],
        verificationStatus: 'VERIFIED'
      }),
      {
        auctionId,
        assetId,
        amount: 480000,
        currency: 'IDR'
      }
    );

    expect(prisma.asset.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: assetId
        }
      })
    );
    expect(prisma.assetAvailability.findFirst).toHaveBeenCalledWith({
      where: {
        assetId,
        OR: [
          {
            status: 'RESERVED',
            occupiedStartAt: { lt: expect.any(Date) },
            occupiedEndAt: { gt: expect.any(Date) }
          },
          { status: 'BLOCKED', startAt: { lt: expect.any(Date) }, endAt: { gt: expect.any(Date) } }
        ]
      }
    });
    expect(prisma.bid.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          auctionId,
          bidderId: vendorBidderId,
          assetId,
          amount: 480000
        })
      })
    );
    expect(result.assetId).toBe(assetId);
  });

  it('requires an asset for categorized reverse auction bids', async () => {
    prisma.auction.findUnique.mockResolvedValue(createCategorizedReverseAuction());

    await expect(
      bidService.create(
        vendorBidderAuth,
        createUser({
          id: vendorBidderId,
          roles: [ROLES.VENDOR],
          verificationStatus: 'VERIFIED'
        }),
        {
          auctionId,
          amount: 480000,
          currency: 'IDR'
        }
      )
    ).rejects.toMatchObject({
      statusCode: 400,
      message: 'Pilih aset atau listing yang akan ditawarkan sebelum mengirim penawaran.'
    });

    expect(prisma.bid.create).not.toHaveBeenCalled();
  });

  it('allows a category-relevant bid before the seller publishes availability', async () => {
    prisma.auction.findUnique.mockResolvedValue(createCategorizedReverseAuction());
    prisma.asset.findUnique.mockResolvedValue(createAsset());
    prisma.assetAvailability.findFirst.mockResolvedValue(null);

    await bidService.create(
      vendorBidderAuth,
      createUser({
        id: vendorBidderId,
        roles: [ROLES.VENDOR],
        verificationStatus: 'VERIFIED'
      }),
      {
        auctionId,
        assetId,
        amount: 480000,
        currency: 'IDR'
      }
    );
    expect(prisma.bid.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          offeredStartAt: expect.any(Date),
          offeredEndAt: expect.any(Date),
          offerSnapshot: expect.objectContaining({ version: 1 })
        })
      })
    );
  });

  it('rejects a reverse bid for an already reserved or blocked interval', async () => {
    prisma.auction.findUnique.mockResolvedValue(
      createCategorizedReverseAuction({
        serviceRequest: {
          id: serviceRequestId,
          categoryId,
          startAt: new Date('2099-10-15T01:00:00Z'),
          endAt: new Date('2099-10-15T03:00:00Z'),
          requestedAttributeValues: []
        }
      })
    );
    prisma.asset.findUnique.mockResolvedValue(createAsset());
    prisma.assetAvailability.findFirst.mockResolvedValue({ status: 'RESERVED' });
    await expect(
      bidService.create(
        vendorBidderAuth,
        createUser({ id: vendorBidderId, roles: [ROLES.VENDOR], verificationStatus: 'VERIFIED' }),
        { auctionId, assetId, amount: 480000, currency: 'IDR' }
      )
    ).rejects.toMatchObject({ statusCode: 409 });
    expect(prisma.bid.create).not.toHaveBeenCalled();
  });

  it('still respects existing operating hours without requiring a published calendar', async () => {
    prisma.auction.findUnique.mockResolvedValue(
      createCategorizedReverseAuction({
        serviceRequest: {
          id: serviceRequestId,
          categoryId,
          startAt: new Date('2099-10-15T01:00:00Z'),
          endAt: new Date('2099-10-15T10:00:00Z'),
          requestedAttributeValues: []
        }
      })
    );
    prisma.asset.findUnique.mockResolvedValue(createAsset());
    prisma.assetAvailability.findMany.mockResolvedValue([
      {
        operatingHours: {
          timeZone: 'Asia/Jakarta',
          daysOfWeek: [1, 2, 3, 4, 5, 6, 7],
          opensAt: '09:00',
          closesAt: '17:00'
        }
      }
    ]);
    await expect(
      bidService.create(
        vendorBidderAuth,
        createUser({ id: vendorBidderId, roles: [ROLES.VENDOR], verificationStatus: 'VERIFIED' }),
        { auctionId, assetId, amount: 480000 }
      )
    ).rejects.toMatchObject({ statusCode: 409 });
    expect(prisma.bid.create).not.toHaveBeenCalled();
  });

  it('keeps notes optional and discloses actual specification differences in the snapshot', async () => {
    prisma.auction.findUnique.mockResolvedValue(createCategorizedReverseAuction());
    prisma.asset.findUnique.mockResolvedValue(
      createAsset({
        attributeValues: [
          {
            id: '99999999-9999-4999-8999-999999999998',
            assetId,
            categoryAttributeId: capacityAttributeId,
            value: 10,
            normalizedText: null,
            normalizedNumber: 10,
            normalizedBoolean: null
          }
        ]
      })
    );

    await bidService.create(
      vendorBidderAuth,
      createUser({
        id: vendorBidderId,
        roles: [ROLES.VENDOR],
        verificationStatus: 'VERIFIED'
      }),
      {
        auctionId,
        assetId,
        amount: 480000,
        currency: 'IDR'
      }
    );
    expect(prisma.bid.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          notes: null,
          offerSnapshot: expect.objectContaining({
            attributes: expect.arrayContaining([
              expect.objectContaining({ requested: 20, offered: 10, needsReview: true })
            ])
          })
        })
      })
    );
  });

  it('rejects differences before a previous offer is withdrawn if the Buyer requires matching specs', async () => {
    const auction = createCategorizedReverseAuction();
    auction.serviceRequest.requireMatchingSpecs = true;
    prisma.auction.findUnique.mockResolvedValue(auction);
    prisma.asset.findUnique.mockResolvedValue(createAsset({ attributeValues: [] }));

    await expect(
      bidService.create(
        vendorBidderAuth,
        createUser({ id: vendorBidderId, roles: [ROLES.VENDOR], verificationStatus: 'VERIFIED' }),
        { auctionId, assetId, amount: 480000 }
      )
    ).rejects.toMatchObject({ statusCode: 422 });
    expect(prisma.bid.updateMany).not.toHaveBeenCalled();
    expect(prisma.bid.create).not.toHaveBeenCalled();
  });

  it('saves disclosed specification differences and an alternative time without changing the request', async () => {
    const auction = createCategorizedReverseAuction();
    prisma.auction.findUnique.mockResolvedValue(auction);
    prisma.asset.findUnique.mockResolvedValue(createAsset({ attributeValues: [] }));
    const offeredStartAt = new Date(Date.now() + 86400000);
    const offeredEndAt = new Date(offeredStartAt.getTime() + 3600000);
    await bidService.create(
      vendorBidderAuth,
      createUser({ id: vendorBidderId, roles: [ROLES.VENDOR], verificationStatus: 'VERIFIED' }),
      {
        auctionId,
        assetId,
        amount: 480000,
        notes: 'Menawarkan alternatif layanan sesuai rincian katalog, bukan kapasitas permintaan awal.',
        offeredStartAt,
        offeredEndAt
      }
    );
    expect(prisma.bid.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          offeredStartAt,
          offeredEndAt,
          offerSnapshot: expect.objectContaining({
            attributes: expect.arrayContaining([
              expect.objectContaining({ needsReview: true, offered: null, requested: 20 })
            ])
          })
        })
      })
    );
    expect(auction.serviceRequest.startAt).not.toEqual(offeredStartAt);
  });

  it.each([
    [{ categoryId: 'other-category' }, 409],
    [{ ownerId: buyerId }, 403],
    [{ status: 'PENDING_APPROVAL' }, 409]
  ])('does not bypass category, ownership or publication policy: %j', async (override, statusCode) => {
    prisma.auction.findUnique.mockResolvedValue(createCategorizedReverseAuction());
    prisma.asset.findUnique.mockResolvedValue(createAsset(override));
    await expect(
      bidService.create(
        vendorBidderAuth,
        createUser({ id: vendorBidderId, roles: [ROLES.VENDOR], verificationStatus: 'VERIFIED' }),
        { auctionId, assetId, amount: 480000 }
      )
    ).rejects.toMatchObject({ statusCode });
    expect(prisma.bid.create).not.toHaveBeenCalled();
  });

  it('accepts another proposal within budget without a hidden undercut requirement', async () => {
    prisma.auction.findUnique.mockResolvedValue(createReverseAuction());
    prisma.bid.findFirst.mockResolvedValue(
      createBid({
        amount: 450000,
        auction: createReverseAuction()
      })
    );

    await bidService.create(
      vendorBidderAuth,
      createUser({
        id: vendorBidderId,
        roles: [ROLES.VENDOR],
        verificationStatus: 'VERIFIED'
      }),
      {
        auctionId,
        assetId,
        amount: 480000,
        currency: 'IDR'
      }
    );
    expect(prisma.bid.create).toHaveBeenCalled();
  });

  it('rejects proposals above the buyer budget while holding the auction lock', async () => {
    prisma.auction.findUnique.mockResolvedValue(createReverseAuction());
    prisma.bid.findFirst.mockResolvedValue(
      createBid({
        amount: 480000,
        auction: createReverseAuction()
      })
    );

    await expect(
      bidService.create(
        vendorBidderAuth,
        createUser({
          id: vendorBidderId,
          roles: [ROLES.VENDOR],
          verificationStatus: 'VERIFIED'
        }),
        {
          auctionId,
          assetId,
          amount: 500001,
          currency: 'IDR'
        }
      )
    ).rejects.toMatchObject({
      statusCode: 409,
      message: 'Harga penawaran tidak boleh melebihi anggaran IDR 500000.00.'
    });

    expect(prisma.$queryRaw).toHaveBeenCalledTimes(3);
    expect(prisma.auction.findUnique).toHaveBeenCalledTimes(2);
    expect(prisma.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
      prisma.bid.findFirst.mock.invocationCallOrder[0]
    );
    expect(prisma.bid.create).not.toHaveBeenCalled();
  });

  it('lists all auction bids for auction creator', async () => {
    prisma.auction.findUnique.mockResolvedValue(createAuction());
    prisma.bid.count.mockResolvedValue(1);
    prisma.bid.findMany.mockResolvedValue([createBid()]);

    const result = await bidService.list(
      {
        auctionId,
        page: 1,
        limit: 20
      },
      auctionCreatorAuth
    );

    expect(prisma.bid.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          auctionId
        }
      })
    );
    expect(result.items).toHaveLength(1);
  });

  it('paginates and summarizes the current account bid history', async () => {
    prisma.bid.count.mockResolvedValue(1);
    prisma.bid.findMany.mockResolvedValue([createBid()]);
    prisma.bid.groupBy.mockResolvedValue([
      { status: BID_STATUSES.ACTIVE, _count: { _all: 3 } },
      { status: BID_STATUSES.WITHDRAWN, _count: { _all: 1 } }
    ]);

    const result = await bidService.listMine(vendorBidderAuth, {
      q: 'regional',
      status: BID_STATUSES.ACTIVE,
      sort: 'AMOUNT_DESC',
      page: 2,
      limit: 5
    });

    expect(prisma.bid.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          bidderId: vendorBidderId,
          status: BID_STATUSES.ACTIVE,
          OR: expect.any(Array)
        }),
        orderBy: [{ amount: 'desc' }, { submittedAt: 'desc' }],
        skip: 5,
        take: 5
      })
    );
    expect(prisma.bid.groupBy).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.not.objectContaining({ status: expect.anything() })
      })
    );
    expect(result.meta).toEqual({ page: 2, limit: 5, total: 1, totalPages: 1 });
    expect(result.facets).toEqual({
      all: 4,
      ACTIVE: 3,
      WITHDRAWN: 1,
      WINNING: 0,
      REJECTED: 0
    });
  });

  it('withdraws active bid while auction is still open', async () => {
    prisma.bid.findUnique.mockResolvedValue(createBid());
    prisma.bid.update.mockResolvedValue(
      createBid({
        status: BID_STATUSES.WITHDRAWN,
        withdrawnAt: new Date('2026-07-01T01:00:00.000Z')
      })
    );
    prisma.notification.create.mockResolvedValue({});

    const result = await bidService.withdraw(bidId, buyerAuth);

    expect(prisma.bid.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: bidId
        },
        data: expect.objectContaining({
          status: BID_STATUSES.WITHDRAWN,
          withdrawnAt: expect.any(Date)
        })
      })
    );
    expect(result.status).toBe(BID_STATUSES.WITHDRAWN);
    expect(prisma.notification.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        userId: auctionCreatorId,
        type: 'BID_WITHDRAWN',
        referenceId: auctionId
      })
    });
    expect(prisma.notification.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        userId: buyerId,
        type: 'BID_WITHDRAWN',
        referenceType: 'AUCTION',
        referenceId: auctionId
      })
    });
  });
});
