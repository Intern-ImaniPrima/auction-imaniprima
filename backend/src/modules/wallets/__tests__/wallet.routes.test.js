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

jest.mock('../wallet.service', () => ({
  getMine: jest.fn(),
  listAllTransactions: jest.fn(),
  listTransactions: jest.fn(),
  topUp: jest.fn()
}));

const request = require('supertest');

const app = require('../../../app');
const { WALLET_TRANSACTION_STATUSES, WALLET_TRANSACTION_TYPES } = require('../../../constants/wallets');
const walletService = require('../wallet.service');

const walletId = '22222222-2222-4222-8222-222222222222';
const idempotencyKey = '33333333-3333-4333-8333-333333333333';

function createWallet(overrides = {}) {
  return {
    id: walletId,
    userId: mockAuthState.userId,
    balance: 100000,
    currency: 'IDR',
    createdAt: '2026-07-01T00:00:00.000Z',
    updatedAt: '2026-07-01T00:00:00.000Z',
    ...overrides
  };
}

describe('Wallet routes', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockAuthState.userId = '11111111-1111-4111-8111-111111111111';
    mockAuthState.roles = ['BUYER'];
  });

  it('retrieves current wallet', async () => {
    walletService.getMine.mockResolvedValue(createWallet());

    const response = await request(app).get('/api/v1/wallet/me');

    expect(response.status).toBe(200);
    expect(response.body.message).toBe('Wallet retrieved successfully');
    expect(walletService.getMine).toHaveBeenCalledWith({
      userId: mockAuthState.userId,
      roles: mockAuthState.roles
    });
  });

  it('tops up wallet with parsed amount and currency', async () => {
    walletService.topUp.mockResolvedValue({
      data: createWallet({
        balance: 150000
      }),
      replayed: false
    });

    const response = await request(app)
      .post('/api/v1/wallet/top-ups')
      .set('Idempotency-Key', idempotencyKey)
      .send({
        amount: '150000',
        currency: 'idr',
        description: 'Initial top up'
      });

    expect(response.status).toBe(201);
    expect(response.body.message).toBe('Wallet topped up successfully');
    expect(response.headers['idempotency-replayed']).toBe('false');
    expect(walletService.topUp).toHaveBeenCalledWith(
      {
        userId: mockAuthState.userId,
        roles: mockAuthState.roles
      },
      {
        amount: 150000,
        currency: 'IDR',
        description: 'Initial top up'
      },
      idempotencyKey
    );
  });

  it('requires an idempotency key for wallet top ups', async () => {
    const response = await request(app).post('/api/v1/wallet/top-ups').send({
      amount: 150000,
      currency: 'IDR'
    });

    expect(response.status).toBe(400);
    expect(response.body.message).toBe('Permintaan belum lengkap. Muat ulang halaman lalu coba lagi.');
    expect(walletService.topUp).not.toHaveBeenCalled();
  });

  it('rejects invalid top up amount', async () => {
    const response = await request(app)
      .post('/api/v1/wallet/top-ups')
      .set('Idempotency-Key', idempotencyKey)
      .send({
        amount: 0,
        currency: 'IDR'
      });

    expect(response.status).toBe(400);
    expect(response.body.message).toBe('Periksa kembali isian Anda.');
    expect(walletService.topUp).not.toHaveBeenCalled();
  });

  it('lists wallet transactions with parsed filters', async () => {
    walletService.listTransactions.mockResolvedValue({
      items: [],
      meta: {
        page: 2,
        limit: 5,
        total: 0,
        totalPages: 0
      }
    });

    const response = await request(app).get(
      `/api/v1/wallet/transactions?type=${WALLET_TRANSACTION_TYPES.TOP_UP}&status=${WALLET_TRANSACTION_STATUSES.SUCCEEDED}&page=2&limit=5`
    );

    expect(response.status).toBe(200);
    expect(response.body.message).toBe('Wallet transactions retrieved successfully');
    expect(walletService.listTransactions).toHaveBeenCalledWith(
      {
        userId: mockAuthState.userId,
        roles: mockAuthState.roles
      },
      {
        type: WALLET_TRANSACTION_TYPES.TOP_UP,
        status: WALLET_TRANSACTION_STATUSES.SUCCEEDED,
        page: 2,
        limit: 5
      }
    );
  });

  it('lists all wallet transactions for admin users', async () => {
    mockAuthState.roles = ['ADMIN'];
    walletService.listAllTransactions.mockResolvedValue({
      items: [],
      meta: {
        page: 1,
        limit: 10,
        total: 0,
        totalPages: 0
      }
    });

    const response = await request(app).get(
      `/api/v1/wallet/transactions/all?type=${WALLET_TRANSACTION_TYPES.PAYMENT}&limit=10`
    );

    expect(response.status).toBe(200);
    expect(walletService.listAllTransactions).toHaveBeenCalledWith({
      type: WALLET_TRANSACTION_TYPES.PAYMENT,
      page: 1,
      limit: 10
    });
  });

  it('blocks non-admin users from listing all wallet transactions', async () => {
    const response = await request(app).get('/api/v1/wallet/transactions/all');

    expect(response.status).toBe(403);
    expect(walletService.listAllTransactions).not.toHaveBeenCalled();
  });
});
