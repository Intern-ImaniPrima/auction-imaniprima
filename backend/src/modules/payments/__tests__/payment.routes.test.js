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

jest.mock('../payment.service', () => ({
  create: jest.fn(),
  getById: jest.fn(),
  getReceipt: jest.fn(),
  list: jest.fn(),
  listMine: jest.fn(),
  markAsPaid: jest.fn()
}));

const request = require('supertest');

const app = require('../../../app');
const {
  PAYMENT_SIMULATION_MODES,
  PAYMENT_STATUSES,
  PAYMENT_TARGET_TYPES
} = require('../../../constants/payments');
const paymentService = require('../payment.service');

const paymentId = '22222222-2222-4222-8222-222222222222';
const orderId = '33333333-3333-4333-8333-333333333333';
const idempotencyKey = '55555555-5555-4555-8555-555555555555';

function createPayment(overrides = {}) {
  return {
    id: paymentId,
    payerId: mockAuthState.userId,
    walletId: '44444444-4444-4444-8444-444444444444',
    markedPaidById: null,
    targetType: PAYMENT_TARGET_TYPES.AUCTION_ORDER,
    simulationMode: PAYMENT_SIMULATION_MODES.WALLET,
    orderId,
    rentalOrderId: null,
    amount: 150000,
    currency: 'IDR',
    status: PAYMENT_STATUSES.SUCCEEDED,
    paidAt: '2026-07-01T01:00:00.000Z',
    markedPaidNote: null,
    failedReason: null,
    receiptNumber: 'SIM-20260701-222222222222',
    createdAt: '2026-07-01T01:00:00.000Z',
    updatedAt: '2026-07-01T01:00:00.000Z',
    payer: null,
    wallet: null,
    markedPaidBy: null,
    order: null,
    rentalOrder: null,
    ...overrides
  };
}

describe('Payment routes', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockAuthState.userId = '11111111-1111-4111-8111-111111111111';
    mockAuthState.roles = ['BUYER'];
  });

  it('creates payment for buyer users', async () => {
    paymentService.create.mockResolvedValue({
      data: createPayment(),
      replayed: false
    });

    const response = await request(app).post('/api/v1/payments').set('Idempotency-Key', idempotencyKey).send({
      targetType: PAYMENT_TARGET_TYPES.AUCTION_ORDER,
      targetId: orderId
    });

    expect(response.status).toBe(201);
    expect(response.body.message).toBe('Payment completed successfully');
    expect(response.headers['idempotency-replayed']).toBe('false');
    expect(paymentService.create).toHaveBeenCalledWith(
      {
        userId: mockAuthState.userId,
        roles: mockAuthState.roles
      },
      expect.objectContaining({
        id: mockAuthState.userId,
        roles: mockAuthState.roles,
        verificationStatus: 'UNVERIFIED'
      }),
      {
        targetType: PAYMENT_TARGET_TYPES.AUCTION_ORDER,
        targetId: orderId
      },
      idempotencyKey
    );
  });

  it('requires an idempotency key for buyer payment', async () => {
    const response = await request(app).post('/api/v1/payments').send({
      targetType: PAYMENT_TARGET_TYPES.AUCTION_ORDER,
      targetId: orderId
    });

    expect(response.status).toBe(400);
    expect(response.body.message).toBe('Permintaan belum lengkap. Muat ulang halaman lalu coba lagi.');
    expect(paymentService.create).not.toHaveBeenCalled();
  });

  it('rejects invalid payment target id', async () => {
    const response = await request(app).post('/api/v1/payments').set('Idempotency-Key', idempotencyKey).send({
      targetType: PAYMENT_TARGET_TYPES.AUCTION_ORDER,
      targetId: 'not-a-uuid'
    });

    expect(response.status).toBe(400);
    expect(response.body.message).toBe('Periksa kembali isian Anda.');
    expect(paymentService.create).not.toHaveBeenCalled();
  });

  it('allows admin to mark a payment target as paid', async () => {
    mockAuthState.roles = ['ADMIN'];
    paymentService.markAsPaid.mockResolvedValue({
      data: createPayment({
        walletId: null,
        markedPaidById: mockAuthState.userId,
        simulationMode: PAYMENT_SIMULATION_MODES.MARK_AS_PAID,
        markedPaidNote: 'Pembayaran simulasi telah diperiksa'
      }),
      replayed: false
    });

    const response = await request(app)
      .post('/api/v1/payments/mark-as-paid')
      .set('Idempotency-Key', idempotencyKey)
      .send({
        targetType: PAYMENT_TARGET_TYPES.AUCTION_ORDER,
        targetId: orderId,
        note: 'Pembayaran simulasi telah diperiksa'
      });

    expect(response.status).toBe(201);
    expect(response.body.message).toBe('Payment marked as paid successfully');
    expect(paymentService.markAsPaid).toHaveBeenCalledWith(
      {
        userId: mockAuthState.userId,
        roles: mockAuthState.roles
      },
      {
        targetType: PAYMENT_TARGET_TYPES.AUCTION_ORDER,
        targetId: orderId,
        note: 'Pembayaran simulasi telah diperiksa'
      },
      idempotencyKey
    );
  });

  it('blocks buyer from marking a payment target as paid', async () => {
    const response = await request(app).post('/api/v1/payments/mark-as-paid').send({
      targetType: PAYMENT_TARGET_TYPES.AUCTION_ORDER,
      targetId: orderId
    });

    expect(response.status).toBe(403);
    expect(response.body.message).toBe('Akun Anda tidak memiliki akses untuk tindakan ini.');
    expect(paymentService.markAsPaid).not.toHaveBeenCalled();
  });

  it('rejects an invalid mark-as-paid note', async () => {
    mockAuthState.roles = ['ADMIN'];

    const response = await request(app)
      .post('/api/v1/payments/mark-as-paid')
      .set('Idempotency-Key', idempotencyKey)
      .send({
        targetType: PAYMENT_TARGET_TYPES.AUCTION_ORDER,
        targetId: orderId,
        note: 'x'
      });

    expect(response.status).toBe(400);
    expect(response.body.message).toBe('Periksa kembali isian Anda.');
    expect(paymentService.markAsPaid).not.toHaveBeenCalled();
  });

  it('lists own payments', async () => {
    paymentService.listMine.mockResolvedValue({
      items: [createPayment()],
      meta: {
        page: 1,
        limit: 20,
        total: 1,
        totalPages: 1
      }
    });

    const response = await request(app).get('/api/v1/payments/me');

    expect(response.status).toBe(200);
    expect(response.body.message).toBe('My payments retrieved successfully');
    expect(paymentService.listMine).toHaveBeenCalledWith(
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

  it('blocks non-admin users from listing all payments', async () => {
    const response = await request(app).get('/api/v1/payments');

    expect(response.status).toBe(403);
    expect(response.body.message).toBe('Akun Anda tidak memiliki akses untuk tindakan ini.');
    expect(paymentService.list).not.toHaveBeenCalled();
  });

  it('lists all payments for admin with parsed filters', async () => {
    mockAuthState.roles = ['ADMIN'];
    paymentService.list.mockResolvedValue({
      items: [createPayment()],
      meta: {
        page: 2,
        limit: 5,
        total: 6,
        totalPages: 2
      }
    });

    const response = await request(app).get(
      `/api/v1/payments?status=${PAYMENT_STATUSES.SUCCEEDED}&targetType=${PAYMENT_TARGET_TYPES.AUCTION_ORDER}&simulationMode=${PAYMENT_SIMULATION_MODES.WALLET}&page=2&limit=5`
    );

    expect(response.status).toBe(200);
    expect(response.body.message).toBe('Payments retrieved successfully');
    expect(paymentService.list).toHaveBeenCalledWith({
      status: PAYMENT_STATUSES.SUCCEEDED,
      targetType: PAYMENT_TARGET_TYPES.AUCTION_ORDER,
      simulationMode: PAYMENT_SIMULATION_MODES.WALLET,
      page: 2,
      limit: 5
    });
  });

  it('retrieves payment detail', async () => {
    paymentService.getById.mockResolvedValue(createPayment());

    const response = await request(app).get(`/api/v1/payments/${paymentId}`);

    expect(response.status).toBe(200);
    expect(response.body.message).toBe('Payment retrieved successfully');
    expect(paymentService.getById).toHaveBeenCalledWith(paymentId, {
      userId: mockAuthState.userId,
      roles: mockAuthState.roles
    });
  });

  it('retrieves a payment receipt by target for an authenticated related user', async () => {
    const receipt = {
      version: 1,
      receiptNumber: 'SIM-20260701-222222222222'
    };
    paymentService.getReceipt.mockResolvedValue(receipt);

    const response = await request(app).get(
      `/api/v1/payments/receipts/${PAYMENT_TARGET_TYPES.AUCTION_ORDER}/${orderId}`
    );

    expect(response.status).toBe(200);
    expect(response.body.message).toBe('Payment receipt retrieved successfully');
    expect(response.body.data).toEqual(receipt);
    expect(paymentService.getReceipt).toHaveBeenCalledWith(PAYMENT_TARGET_TYPES.AUCTION_ORDER, orderId, {
      userId: mockAuthState.userId,
      roles: mockAuthState.roles
    });
  });

  it('rejects invalid payment receipt target parameters', async () => {
    const response = await request(app).get(
      `/api/v1/payments/receipts/${PAYMENT_TARGET_TYPES.RENTAL_ORDER}/not-a-uuid`
    );

    expect(response.status).toBe(400);
    expect(response.body.message).toBe('Periksa kembali isian Anda.');
    expect(paymentService.getReceipt).not.toHaveBeenCalled();
  });
});
