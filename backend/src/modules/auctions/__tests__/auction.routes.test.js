const mockAuthState = {
  userId: '11111111-1111-4111-8111-111111111111',
  roles: ['VENDOR'],
  verificationStatus: 'VERIFIED'
};

jest.mock('../../../middlewares/auth.middleware', () => ({
  authenticateMfaEnrollment: jest.requireActual('../../../middlewares/auth.middleware')
    .authenticateMfaEnrollment,
  authenticate: (req, res, next) => {
    req.auth = {
      userId: mockAuthState.userId,
      roles: mockAuthState.roles
    };
    req.user = {
      id: mockAuthState.userId,
      roles: mockAuthState.roles,
      verificationStatus: mockAuthState.verificationStatus
    };
    next();
  },
  authorizeRoles:
    (...allowedRoles) =>
    (req, res, next) => {
      const HttpError = require('../../../utils/http-error');
      const hasAllowedRole = req.auth.roles.some((role) => allowedRoles.includes(role));

      if (!hasAllowedRole) {
        return next(new HttpError(403, 'Insufficient role permission'));
      }

      return next();
    }
}));

jest.mock('../auction.service', () => ({
  cancel: jest.fn(),
  close: jest.fn(),
  create: jest.fn(),
  getById: jest.fn(),
  list: jest.fn(),
  listMine: jest.fn(),
  publish: jest.fn(),
  selectWinner: jest.fn(),
  update: jest.fn()
}));

jest.mock('../seller-opportunity.service', () => ({
  list: jest.fn()
}));

const request = require('supertest');

const app = require('../../../app');
const { AUCTION_STATUSES, AUCTION_TYPES } = require('../../../constants/auctions');
const auctionService = require('../auction.service');
const sellerOpportunityService = require('../seller-opportunity.service');

const auctionId = '22222222-2222-4222-8222-222222222222';
const availabilityId = '33333333-3333-4333-8333-333333333333';
const serviceRequestId = '55555555-5555-4555-8555-555555555555';
const categoryId = '66666666-6666-4666-8666-666666666666';
const categoryAttributeId = '77777777-7777-4777-8777-777777777777';
const bidId = '88888888-8888-4888-8888-888888888888';

function createAuction(overrides = {}) {
  return {
    id: auctionId,
    creatorId: mockAuthState.userId,
    assetId: '44444444-4444-4444-8444-444444444444',
    availabilityId,
    serviceRequestId: null,
    title: 'Secure Document Delivery Auction',
    description: 'Auction for secure document delivery service',
    auctionType: AUCTION_TYPES.FORWARD,
    status: AUCTION_STATUSES.DRAFT,
    startAt: '2026-07-02T01:00:00.000Z',
    endAt: '2026-07-02T03:00:00.000Z',
    startingPrice: 100000,
    reservePrice: null,
    bidStepAmount: 5000,
    currency: 'IDR',
    publishedAt: null,
    cancelledAt: null,
    closedAt: null,
    createdAt: '2026-07-01T00:00:00.000Z',
    updatedAt: '2026-07-01T00:00:00.000Z',
    asset: null,
    availability: null,
    serviceRequest: null,
    creator: null,
    ...overrides
  };
}

describe('Auction routes', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockAuthState.userId = '11111111-1111-4111-8111-111111111111';
    mockAuthState.roles = ['VENDOR'];
    mockAuthState.verificationStatus = 'VERIFIED';
  });

  it('creates an auction draft for vendor users', async () => {
    auctionService.create.mockResolvedValue(createAuction());

    const response = await request(app).post('/api/v1/auctions').send({
      availabilityId,
      title: 'Secure Document Delivery Auction',
      description: 'Auction for secure document delivery service',
      auctionType: AUCTION_TYPES.FORWARD,
      startAt: '2026-07-02T01:00:00.000Z',
      endAt: '2026-07-02T03:00:00.000Z',
      startingPrice: 100000,
      bidStepAmount: 5000,
      currency: 'idr'
    });

    expect(response.status).toBe(201);
    expect(response.body.message).toBe('Auction created successfully');
    expect(auctionService.create).toHaveBeenCalledWith(
      {
        userId: mockAuthState.userId,
        roles: mockAuthState.roles
      },
      expect.objectContaining({
        verificationStatus: 'VERIFIED'
      }),
      expect.objectContaining({
        availabilityId,
        currency: 'IDR',
        startAt: expect.any(Date),
        endAt: expect.any(Date)
      })
    );
  });

  it('creates a reverse auction draft for buyer users', async () => {
    mockAuthState.userId = '66666666-6666-4666-8666-666666666666';
    mockAuthState.roles = ['BUYER'];
    mockAuthState.verificationStatus = 'UNVERIFIED';
    auctionService.create.mockResolvedValue(
      createAuction({
        creatorId: mockAuthState.userId,
        assetId: null,
        availabilityId: null,
        serviceRequestId,
        auctionType: AUCTION_TYPES.REVERSE,
        title: 'Reverse Auction for Document Pickup'
      })
    );

    const response = await request(app).post('/api/v1/auctions').send({
      serviceRequestId,
      title: 'Reverse Auction for Document Pickup',
      auctionType: AUCTION_TYPES.REVERSE,
      startAt: '2026-07-02T01:00:00.000Z',
      endAt: '2026-07-02T03:00:00.000Z',
      startingPrice: 500000,
      bidStepAmount: 10000,
      currency: 'idr'
    });

    expect(response.status).toBe(201);
    expect(response.body.message).toBe('Auction created successfully');
    expect(auctionService.create).toHaveBeenCalledWith(
      {
        userId: mockAuthState.userId,
        roles: mockAuthState.roles
      },
      expect.objectContaining({
        roles: ['BUYER']
      }),
      expect.objectContaining({
        serviceRequestId,
        auctionType: AUCTION_TYPES.REVERSE,
        currency: 'IDR',
        startAt: expect.any(Date),
        endAt: expect.any(Date)
      })
    );
  });

  it('rejects invalid auction date ranges', async () => {
    const response = await request(app).post('/api/v1/auctions').send({
      availabilityId,
      title: 'Secure Document Delivery Auction',
      auctionType: AUCTION_TYPES.FORWARD,
      startAt: '2026-07-02T03:00:00.000Z',
      endAt: '2026-07-02T01:00:00.000Z',
      startingPrice: 100000
    });

    expect(response.status).toBe(400);
    expect(response.body.message).toBe('Periksa kembali isian Anda.');
    expect(auctionService.create).not.toHaveBeenCalled();
  });

  it('rejects reverse auction payload that still sends availability id', async () => {
    const response = await request(app).post('/api/v1/auctions').send({
      availabilityId,
      serviceRequestId,
      title: 'Reverse Auction for Document Pickup',
      auctionType: AUCTION_TYPES.REVERSE,
      startAt: '2026-07-02T01:00:00.000Z',
      endAt: '2026-07-02T03:00:00.000Z',
      startingPrice: 500000
    });

    expect(response.status).toBe(400);
    expect(response.body.message).toBe('Periksa kembali isian Anda.');
    expect(auctionService.create).not.toHaveBeenCalled();
  });

  it('lists auctions with parsed query values', async () => {
    auctionService.list.mockResolvedValue({
      items: [
        createAuction({
          status: AUCTION_STATUSES.SCHEDULED
        })
      ],
      meta: {
        page: 2,
        limit: 5,
        total: 6,
        totalPages: 2
      }
    });

    const requestedAttributeFilters = encodeURIComponent(
      JSON.stringify([
        {
          categoryAttributeId,
          min: 20
        }
      ])
    );

    const response = await request(app).get(
      `/api/v1/auctions?status=${AUCTION_STATUSES.SCHEDULED}&auctionType=${AUCTION_TYPES.REVERSE}&serviceRequestCategoryId=${categoryId}&requestedAttributeFilters=${requestedAttributeFilters}&page=2&limit=5`
    );

    expect(response.status).toBe(200);
    expect(response.body.message).toBe('Auctions retrieved successfully');
    expect(auctionService.list).toHaveBeenCalledWith(
      {
        status: AUCTION_STATUSES.SCHEDULED,
        auctionType: AUCTION_TYPES.REVERSE,
        serviceRequestCategoryId: categoryId,
        requestedAttributeFilters: [
          {
            categoryAttributeId,
            min: 20
          }
        ],
        page: 2,
        limit: 5
      },
      {
        userId: mockAuthState.userId,
        roles: mockAuthState.roles
      }
    );
  });

  it('lists matched seller opportunities with normalized query values', async () => {
    sellerOpportunityService.list.mockResolvedValue({
      items: [],
      meta: { page: 2, limit: 6, total: 8, totalPages: 2 },
      facets: { all: 12, matched: 8, urgent: 2 }
    });

    const response = await request(app).get(
      `/api/v1/auctions/opportunities?q=venue&filter=MATCHED&categoryId=${categoryId}&sort=BUDGET_DESC&page=2&limit=6`
    );

    expect(response.status).toBe(200);
    expect(response.body.message).toBe('Seller opportunities retrieved successfully');
    expect(sellerOpportunityService.list).toHaveBeenCalledWith(
      {
        userId: mockAuthState.userId,
        roles: mockAuthState.roles
      },
      {
        q: 'venue',
        filter: 'MATCHED',
        categoryId,
        sort: 'BUDGET_DESC',
        page: 2,
        limit: 6
      }
    );
  });

  it('allows buyer users to list own auctions', async () => {
    mockAuthState.roles = ['BUYER'];
    auctionService.listMine.mockResolvedValue({
      items: [
        createAuction({
          creatorId: mockAuthState.userId,
          assetId: null,
          availabilityId: null,
          serviceRequestId,
          auctionType: AUCTION_TYPES.REVERSE
        })
      ],
      meta: {
        page: 1,
        limit: 20,
        total: 1,
        totalPages: 1
      }
    });

    const response = await request(app).get('/api/v1/auctions/me');

    expect(response.status).toBe(200);
    expect(response.body.message).toBe('My auctions retrieved successfully');
    expect(auctionService.listMine).toHaveBeenCalledWith(mockAuthState.userId, {
      page: 1,
      limit: 20
    });
  });

  it('publishes an auction', async () => {
    auctionService.publish.mockResolvedValue(
      createAuction({
        status: AUCTION_STATUSES.SCHEDULED,
        publishedAt: '2026-07-01T00:00:00.000Z'
      })
    );

    const response = await request(app).patch(`/api/v1/auctions/${auctionId}/publish`);

    expect(response.status).toBe(200);
    expect(response.body.message).toBe('Auction published successfully');
    expect(auctionService.publish).toHaveBeenCalledWith(
      auctionId,
      {
        userId: mockAuthState.userId,
        roles: mockAuthState.roles
      },
      expect.objectContaining({
        verificationStatus: 'VERIFIED'
      })
    );
  });

  it('allows a buyer to select a reverse auction winner explicitly', async () => {
    mockAuthState.roles = ['BUYER'];
    auctionService.selectWinner.mockResolvedValue(
      createAuction({
        creatorId: mockAuthState.userId,
        assetId: null,
        availabilityId: null,
        serviceRequestId,
        auctionType: AUCTION_TYPES.REVERSE,
        status: AUCTION_STATUSES.CLOSED
      })
    );

    const response = await request(app).patch(`/api/v1/auctions/${auctionId}/select-winner`).send({ bidId });

    expect(response.status).toBe(200);
    expect(response.body.message).toBe('Auction winner selected successfully');
    expect(auctionService.selectWinner).toHaveBeenCalledWith(
      auctionId,
      {
        userId: mockAuthState.userId,
        roles: ['BUYER']
      },
      bidId
    );
  });

  it('rejects invalid winner bid id', async () => {
    mockAuthState.roles = ['BUYER'];

    const response = await request(app)
      .patch(`/api/v1/auctions/${auctionId}/select-winner`)
      .send({ bidId: 'not-a-uuid' });

    expect(response.status).toBe(400);
    expect(auctionService.selectWinner).not.toHaveBeenCalled();
  });
});
