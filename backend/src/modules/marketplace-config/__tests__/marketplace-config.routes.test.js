const mockAuthState = {
  userId: '11111111-1111-4111-8111-111111111111',
  roles: ['ADMIN']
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
      roles: mockAuthState.roles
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

jest.mock('../marketplace-config.service', () => ({
  get: jest.fn(),
  update: jest.fn()
}));

const request = require('supertest');

const app = require('../../../app');
const marketplaceConfigService = require('../marketplace-config.service');

function createConfig(overrides = {}) {
  return {
    id: 'config-1',
    listingApprovalRequired: true,
    sellerKybRequired: true,
    buyerKycRequired: false,
    buyerKycThresholdAmount: null,
    marketplaceMode: 'MULTI_SELLER',
    defaultCurrency: 'IDR',
    paymentSimulationMode: 'WALLET',
    ...overrides
  };
}

describe('Marketplace config routes', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockAuthState.roles = ['ADMIN'];
  });

  it('retrieves marketplace config for admins', async () => {
    marketplaceConfigService.get.mockResolvedValue(createConfig());

    const response = await request(app).get('/api/v1/marketplace-config');

    expect(response.status).toBe(200);
    expect(response.body.message).toBe('Marketplace config retrieved successfully');
    expect(marketplaceConfigService.get).toHaveBeenCalled();
  });

  it('updates marketplace config with normalized currency and a supported simulation mode', async () => {
    marketplaceConfigService.update.mockResolvedValue(
      createConfig({
        buyerKycRequired: true,
        defaultCurrency: 'IDR',
        paymentSimulationMode: 'MARK_AS_PAID'
      })
    );

    const response = await request(app).patch('/api/v1/marketplace-config').send({
      buyerKycRequired: true,
      defaultCurrency: 'idr',
      paymentSimulationMode: 'MARK_AS_PAID'
    });

    expect(response.status).toBe(200);
    expect(response.body.message).toBe('Marketplace config updated successfully');
    expect(marketplaceConfigService.update).toHaveBeenCalledWith(
      {
        userId: mockAuthState.userId,
        roles: mockAuthState.roles
      },
      {
        buyerKycRequired: true,
        defaultCurrency: 'IDR',
        paymentSimulationMode: 'MARK_AS_PAID'
      }
    );
  });

  it('rejects an unsupported payment simulation mode', async () => {
    const response = await request(app).patch('/api/v1/marketplace-config').send({
      paymentSimulationMode: 'PAYMENT_GATEWAY'
    });

    expect(response.status).toBe(400);
    expect(response.body.message).toBe('Periksa kembali isian Anda.');
    expect(marketplaceConfigService.update).not.toHaveBeenCalled();
  });

  it('blocks non-admin users', async () => {
    mockAuthState.roles = ['BUYER'];

    const response = await request(app).get('/api/v1/marketplace-config');

    expect(response.status).toBe(403);
    expect(marketplaceConfigService.get).not.toHaveBeenCalled();
  });
});
