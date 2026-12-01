const mockAuthState = {
  userId: '11111111-1111-4111-8111-111111111111',
  roles: ['BUYER']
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
      verificationStatus: 'UNVERIFIED'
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

jest.mock('../order.service', () => ({
  acknowledge: jest.fn(),
  cancel: jest.fn(),
  complete: jest.fn(),
  getById: jest.fn(),
  list: jest.fn(),
  listTimeline: jest.fn(),
  listMine: jest.fn(),
  listWorkspace: jest.fn()
}));

const request = require('supertest');

const app = require('../../../app');
const { ORDER_STATUSES, ORDER_TYPES } = require('../../../constants/orders');
const orderService = require('../order.service');

const orderId = '22222222-2222-4222-8222-222222222222';
const auctionId = '33333333-3333-4333-8333-333333333333';
const winningBidId = '44444444-4444-4444-8444-444444444444';

function createOrder(overrides = {}) {
  return {
    id: orderId,
    orderType: ORDER_TYPES.FORWARD_AUCTION,
    auctionId,
    winningBidId,
    buyerId: mockAuthState.userId,
    vendorId: '55555555-5555-4555-8555-555555555555',
    assetId: '66666666-6666-4666-8666-666666666666',
    availabilityId: '77777777-7777-4777-8777-777777777777',
    serviceRequestId: null,
    amount: 150000,
    currency: 'IDR',
    status: ORDER_STATUSES.PENDING_PAYMENT,
    notes: null,
    paymentExpiresAt: '2026-07-01T00:30:00.000Z',
    confirmedAt: null,
    cancelledAt: null,
    completedAt: null,
    createdAt: '2026-07-01T00:00:00.000Z',
    updatedAt: '2026-07-01T00:00:00.000Z',
    buyer: null,
    vendor: null,
    auction: null,
    winningBid: null,
    asset: null,
    availability: null,
    serviceRequest: null,
    ...overrides
  };
}

function createTimelineEvent(overrides = {}) {
  return {
    id: '99999999-9999-4999-8999-999999999999',
    targetType: 'AUCTION_ORDER',
    orderId,
    rentalOrderId: null,
    actorId: mockAuthState.userId,
    eventType: 'CREATED',
    fromStatus: null,
    toStatus: ORDER_STATUSES.PENDING_PAYMENT,
    title: 'Order dibuat',
    message: 'Order dibuat dan menunggu pembayaran.',
    metadata: null,
    occurredAt: '2026-07-01T00:00:00.000Z',
    createdAt: '2026-07-01T00:00:00.000Z',
    actor: null,
    ...overrides
  };
}

describe('Order routes', () => {
  it('accepts Seller readiness with a validated optional note', async () => {
    mockAuthState.roles = ['VENDOR'];
    orderService.acknowledge.mockResolvedValue(
      createOrder({ orderType: 'REVERSE_AUCTION', status: 'CONFIRMED' })
    );
    await request(app).patch(`/api/v1/orders/${orderId}/acknowledge`).send({ note: ' siap ' }).expect(200);
    expect(orderService.acknowledge).toHaveBeenCalledWith(
      orderId,
      expect.objectContaining({ roles: ['VENDOR'] }),
      { note: 'siap' }
    );
  });
  it.each(['BUYER', 'ADMIN'])('does not allow %s to acknowledge as Seller', async (role) => {
    mockAuthState.roles = [role];
    await request(app).patch(`/api/v1/orders/${orderId}/acknowledge`).send({}).expect(403);
    expect(orderService.acknowledge).not.toHaveBeenCalled();
  });
  it('rejects an oversized readiness note', async () => {
    mockAuthState.roles = ['VENDOR'];
    await request(app)
      .patch(`/api/v1/orders/${orderId}/acknowledge`)
      .send({ note: 'x'.repeat(501) })
      .expect(400);
    expect(orderService.acknowledge).not.toHaveBeenCalled();
  });
  beforeEach(() => {
    jest.clearAllMocks();
    mockAuthState.userId = '11111111-1111-4111-8111-111111111111';
    mockAuthState.roles = ['BUYER'];
  });

  it('lists own orders', async () => {
    orderService.listMine.mockResolvedValue({
      items: [createOrder()],
      meta: {
        page: 1,
        limit: 20,
        total: 1,
        totalPages: 1
      }
    });

    const response = await request(app).get('/api/v1/orders/me');

    expect(response.status).toBe(200);
    expect(response.body.message).toBe('My orders retrieved successfully');
    expect(orderService.listMine).toHaveBeenCalledWith(
      {
        userId: mockAuthState.userId,
        roles: mockAuthState.roles
      },
      {
        page: 1,
        limit: 20
      }
    );
  });

  it('loads a parsed combined order workspace query', async () => {
    orderService.listWorkspace.mockResolvedValue({
      items: [],
      meta: { page: 2, limit: 6, total: 7, totalPages: 2 },
      facets: { all: 7, actionRequired: 1, inProgress: 4, completed: 2, cancelled: 1 }
    });

    const response = await request(app).get(
      '/api/v1/orders/me/workspace?q=regional&statusGroup=IN_PROGRESS&kind=RENTAL&sort=SERVICE_ASC&page=2&limit=6'
    );

    expect(response.status).toBe(200);
    expect(response.body.message).toBe('Order workspace retrieved successfully');
    expect(orderService.listWorkspace).toHaveBeenCalledWith(
      { userId: mockAuthState.userId, roles: mockAuthState.roles },
      {
        q: 'regional',
        statusGroup: 'IN_PROGRESS',
        kind: 'RENTAL',
        sort: 'SERVICE_ASC',
        page: 2,
        limit: 6
      }
    );
  });

  it('blocks non-admin users from listing all orders', async () => {
    const response = await request(app).get('/api/v1/orders');

    expect(response.status).toBe(403);
    expect(response.body.message).toBe('Akun Anda tidak memiliki akses untuk tindakan ini.');
    expect(orderService.list).not.toHaveBeenCalled();
  });

  it('lists all orders for admin with parsed filters', async () => {
    mockAuthState.roles = ['ADMIN'];
    orderService.list.mockResolvedValue({
      items: [createOrder()],
      meta: {
        page: 2,
        limit: 5,
        total: 6,
        totalPages: 2
      }
    });

    const response = await request(app).get(
      `/api/v1/orders?status=${ORDER_STATUSES.PENDING_PAYMENT}&orderType=${ORDER_TYPES.FORWARD_AUCTION}&search=Buyer%20User&page=2&limit=5`
    );

    expect(response.status).toBe(200);
    expect(response.body.message).toBe('Orders retrieved successfully');
    expect(orderService.list).toHaveBeenCalledWith({
      status: ORDER_STATUSES.PENDING_PAYMENT,
      orderType: ORDER_TYPES.FORWARD_AUCTION,
      search: 'Buyer User',
      page: 2,
      limit: 5
    });
  });

  it('rejects an admin order search shorter than two characters', async () => {
    mockAuthState.roles = ['ADMIN'];

    const response = await request(app).get('/api/v1/orders?search=x');

    expect(response.status).toBe(400);
    expect(response.body.message).toBe('Periksa kembali isian Anda.');
    expect(orderService.list).not.toHaveBeenCalled();
  });

  it('retrieves order detail', async () => {
    orderService.getById.mockResolvedValue(createOrder());

    const response = await request(app).get(`/api/v1/orders/${orderId}`);

    expect(response.status).toBe(200);
    expect(response.body.message).toBe('Order retrieved successfully');
    expect(orderService.getById).toHaveBeenCalledWith(orderId, {
      userId: mockAuthState.userId,
      roles: mockAuthState.roles
    });
  });

  it('retrieves order timeline', async () => {
    orderService.listTimeline.mockResolvedValue([createTimelineEvent()]);

    const response = await request(app).get(`/api/v1/orders/${orderId}/timeline`);

    expect(response.status).toBe(200);
    expect(response.body.message).toBe('Order timeline retrieved successfully');
    expect(response.body.data).toHaveLength(1);
    expect(orderService.listTimeline).toHaveBeenCalledWith(orderId, {
      userId: mockAuthState.userId,
      roles: mockAuthState.roles
    });
  });

  it('cancels order', async () => {
    orderService.cancel.mockResolvedValue(
      createOrder({
        status: ORDER_STATUSES.CANCELLED,
        cancelledAt: '2026-07-01T02:00:00.000Z'
      })
    );

    const response = await request(app).patch(`/api/v1/orders/${orderId}/cancel`);

    expect(response.status).toBe(200);
    expect(response.body.message).toBe('Order cancelled successfully');
    expect(orderService.cancel).toHaveBeenCalledWith(
      orderId,
      {
        userId: mockAuthState.userId,
        roles: mockAuthState.roles
      },
      {}
    );
  });

  it('passes a validated cancellation reason to the order service', async () => {
    mockAuthState.roles = ['ADMIN'];
    orderService.cancel.mockResolvedValue(
      createOrder({
        status: ORDER_STATUSES.CANCELLED,
        cancelledAt: '2026-07-01T02:00:00.000Z'
      })
    );

    const response = await request(app).patch(`/api/v1/orders/${orderId}/cancel`).send({
      reason: 'Data transaksi perlu dikoreksi oleh admin.'
    });

    expect(response.status).toBe(200);
    expect(orderService.cancel).toHaveBeenCalledWith(
      orderId,
      {
        userId: mockAuthState.userId,
        roles: mockAuthState.roles
      },
      {
        reason: 'Data transaksi perlu dikoreksi oleh admin.'
      }
    );
  });

  it('rejects a cancellation reason shorter than ten characters', async () => {
    const response = await request(app).patch(`/api/v1/orders/${orderId}/cancel`).send({
      reason: 'singkat'
    });

    expect(response.status).toBe(400);
    expect(orderService.cancel).not.toHaveBeenCalled();
  });

  it('completes order', async () => {
    mockAuthState.roles = ['VENDOR'];
    orderService.complete.mockResolvedValue(
      createOrder({
        status: ORDER_STATUSES.COMPLETED,
        completedAt: '2026-07-01T03:00:00.000Z'
      })
    );

    const response = await request(app).patch(`/api/v1/orders/${orderId}/complete`).send({
      completionNote: 'Layanan pengiriman selesai sesuai jadwal.'
    });

    expect(response.status).toBe(200);
    expect(response.body.message).toBe('Order completed successfully');
    expect(orderService.complete).toHaveBeenCalledWith(
      orderId,
      {
        userId: mockAuthState.userId,
        roles: mockAuthState.roles
      },
      {
        completionNote: 'Layanan pengiriman selesai sesuai jadwal.'
      }
    );
  });

  it('rejects buyer attempts to complete an auction order', async () => {
    const response = await request(app).patch(`/api/v1/orders/${orderId}/complete`).send({
      completionNote: 'Layanan pengiriman selesai sesuai jadwal.'
    });

    expect(response.status).toBe(403);
    expect(orderService.complete).not.toHaveBeenCalled();
  });

  it('rejects an invalid auction order completion note', async () => {
    mockAuthState.roles = ['VENDOR'];

    const response = await request(app).patch(`/api/v1/orders/${orderId}/complete`).send({
      completionNote: 'selesai'
    });

    expect(response.status).toBe(400);
    expect(orderService.complete).not.toHaveBeenCalled();
  });
});
