const mockAuthState = {
  userId: '11111111-1111-4111-8111-111111111111',
  roles: ['BUYER'],
  verificationStatus: 'UNVERIFIED'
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

jest.mock('../bid.service', () => ({
  create: jest.fn(),
  getById: jest.fn(),
  list: jest.fn(),
  listMine: jest.fn(),
  withdraw: jest.fn()
}));

const request = require('supertest');

const app = require('../../../app');
const { BID_STATUSES } = require('../../../constants/bids');
const bidService = require('../bid.service');

const auctionId = '22222222-2222-4222-8222-222222222222';
const bidId = '33333333-3333-4333-8333-333333333333';
const assetId = '44444444-4444-4444-8444-444444444444';

function createBid(overrides = {}) {
  return {
    id: bidId,
    auctionId,
    bidderId: mockAuthState.userId,
    amount: 100000,
    currency: 'IDR',
    status: BID_STATUSES.ACTIVE,
    notes: null,
    submittedAt: '2026-07-01T00:00:00.000Z',
    withdrawnAt: null,
    createdAt: '2026-07-01T00:00:00.000Z',
    updatedAt: '2026-07-01T00:00:00.000Z',
    bidder: null,
    auction: null,
    ...overrides
  };
}

describe('Bid routes', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockAuthState.userId = '11111111-1111-4111-8111-111111111111';
    mockAuthState.roles = ['BUYER'];
    mockAuthState.verificationStatus = 'UNVERIFIED';
  });

  it('creates a bid with parsed currency and amount', async () => {
    bidService.create.mockResolvedValue(createBid());

    const response = await request(app).post('/api/v1/bids').send({
      auctionId,
      assetId,
      amount: '100000',
      currency: 'idr',
      notes: 'Initial bid'
    });

    expect(response.status).toBe(201);
    expect(response.body.message).toBe('Bid created successfully');
    expect(bidService.create).toHaveBeenCalledWith(
      {
        userId: mockAuthState.userId,
        roles: mockAuthState.roles
      },
      expect.objectContaining({
        roles: ['BUYER']
      }),
      {
        auctionId,
        assetId,
        amount: 100000,
        currency: 'IDR',
        notes: 'Initial bid'
      }
    );
  });

  it('rejects invalid bid amount', async () => {
    const response = await request(app).post('/api/v1/bids').send({
      auctionId,
      amount: -1,
      currency: 'IDR'
    });

    expect(response.status).toBe(400);
    expect(response.body.message).toBe('Periksa kembali isian Anda.');
    expect(bidService.create).not.toHaveBeenCalled();
  });

  it('lists bids with parsed query values', async () => {
    bidService.list.mockResolvedValue({
      items: [createBid()],
      meta: {
        page: 2,
        limit: 5,
        total: 6,
        totalPages: 2
      }
    });

    const response = await request(app).get(
      `/api/v1/bids?auctionId=${auctionId}&status=${BID_STATUSES.ACTIVE}&page=2&limit=5`
    );

    expect(response.status).toBe(200);
    expect(response.body.message).toBe('Bids retrieved successfully');
    expect(bidService.list).toHaveBeenCalledWith(
      {
        auctionId,
        status: BID_STATUSES.ACTIVE,
        page: 2,
        limit: 5
      },
      {
        userId: mockAuthState.userId,
        roles: mockAuthState.roles
      }
    );
  });

  it('lists own bids', async () => {
    bidService.listMine.mockResolvedValue({
      items: [createBid()],
      meta: {
        page: 1,
        limit: 20,
        total: 1,
        totalPages: 1
      }
    });

    const response = await request(app).get(
      `/api/v1/bids/me?q=regional&status=${BID_STATUSES.ACTIVE}&sort=AMOUNT_ASC&page=2&limit=5`
    );

    expect(response.status).toBe(200);
    expect(response.body.message).toBe('My bids retrieved successfully');
    expect(bidService.listMine).toHaveBeenCalledWith(
      {
        userId: mockAuthState.userId,
        roles: mockAuthState.roles
      },
      {
        q: 'regional',
        status: BID_STATUSES.ACTIVE,
        sort: 'AMOUNT_ASC',
        page: 2,
        limit: 5
      }
    );
  });

  it('withdraws a bid', async () => {
    bidService.withdraw.mockResolvedValue(
      createBid({
        status: BID_STATUSES.WITHDRAWN,
        withdrawnAt: '2026-07-01T01:00:00.000Z'
      })
    );

    const response = await request(app).patch(`/api/v1/bids/${bidId}/withdraw`);

    expect(response.status).toBe(200);
    expect(response.body.message).toBe('Bid withdrawn successfully');
    expect(bidService.withdraw).toHaveBeenCalledWith(bidId, {
      userId: mockAuthState.userId,
      roles: mockAuthState.roles
    });
  });
});
