const mockAuthState = {
  userId: '11111111-1111-4111-8111-111111111111',
  roles: ['VENDOR'],
  verificationStatus: 'VERIFIED'
};

jest.mock('../../../middlewares/auth.middleware', () => ({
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

jest.mock('../asset.service', () => ({
  archive: jest.fn(),
  create: jest.fn(),
  getById: jest.fn(),
  list: jest.fn(),
  listMine: jest.fn(),
  update: jest.fn()
}));

const request = require('supertest');

const app = require('../../../app');
const { ASSET_STATUSES, ASSET_TYPES } = require('../../../constants/assets');
const assetService = require('../asset.service');

const assetId = '22222222-2222-4222-8222-222222222222';

function createAsset(overrides = {}) {
  return {
    id: assetId,
    ownerId: mockAuthState.userId,
    name: 'Document Courier Fleet',
    description: 'Fleet for secure document delivery',
    assetType: ASSET_TYPES.COURIER_SERVICE,
    status: ASSET_STATUSES.ACTIVE,
    baseLocation: 'Jakarta',
    serviceArea: 'Jabodetabek',
    capacityValue: 10,
    capacityUnit: 'package',
    metadata: null,
    createdAt: '2026-07-01T00:00:00.000Z',
    updatedAt: '2026-07-01T00:00:00.000Z',
    owner: null,
    ...overrides
  };
}

describe('Asset routes', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockAuthState.userId = '11111111-1111-4111-8111-111111111111';
    mockAuthState.roles = ['VENDOR'];
    mockAuthState.verificationStatus = 'VERIFIED';
  });

  it('creates an asset for vendor users', async () => {
    assetService.create.mockResolvedValue(createAsset());

    const response = await request(app).post('/api/v1/assets').send({
      name: 'Document Courier Fleet',
      description: 'Fleet for secure document delivery',
      assetType: ASSET_TYPES.COURIER_SERVICE,
      baseLocation: 'Jakarta',
      serviceArea: 'Jabodetabek',
      capacityValue: 10,
      capacityUnit: 'package'
    });

    expect(response.status).toBe(201);
    expect(response.body.message).toBe('Asset created successfully');
    expect(assetService.create).toHaveBeenCalledWith(
      {
        userId: mockAuthState.userId,
        roles: mockAuthState.roles
      },
      expect.objectContaining({
        verificationStatus: 'VERIFIED'
      }),
      expect.objectContaining({
        name: 'Document Courier Fleet',
        capacityValue: 10
      })
    );
  });

  it('rejects invalid asset payloads', async () => {
    const response = await request(app).post('/api/v1/assets').send({
      name: 'A',
      assetType: 'UNKNOWN',
      baseLocation: ''
    });

    expect(response.status).toBe(400);
    expect(response.body.message).toBe('Validation failed');
    expect(assetService.create).not.toHaveBeenCalled();
  });

  it('lists assets with parsed query values', async () => {
    assetService.list.mockResolvedValue({
      items: [createAsset()],
      meta: {
        page: 2,
        limit: 5,
        total: 6,
        totalPages: 2
      }
    });

    const response = await request(app).get(`/api/v1/assets?assetType=${ASSET_TYPES.COURIER_SERVICE}&page=2&limit=5`);

    expect(response.status).toBe(200);
    expect(response.body.data.meta.page).toBe(2);
    expect(assetService.list).toHaveBeenCalledWith(
      {
        assetType: ASSET_TYPES.COURIER_SERVICE,
        page: 2,
        limit: 5
      },
      {
        userId: mockAuthState.userId,
        roles: mockAuthState.roles
      }
    );
  });

  it('blocks non-vendor users from listing own assets', async () => {
    mockAuthState.roles = ['BUYER'];

    const response = await request(app).get('/api/v1/assets/me');

    expect(response.status).toBe(403);
    expect(response.body.message).toBe('Insufficient role permission');
    expect(assetService.listMine).not.toHaveBeenCalled();
  });

  it('archives an asset', async () => {
    assetService.archive.mockResolvedValue(
      createAsset({
        status: ASSET_STATUSES.ARCHIVED
      })
    );

    const response = await request(app).patch(`/api/v1/assets/${assetId}/archive`);

    expect(response.status).toBe(200);
    expect(response.body.message).toBe('Asset archived successfully');
    expect(assetService.archive).toHaveBeenCalledWith(assetId, {
      userId: mockAuthState.userId,
      roles: mockAuthState.roles
    });
  });
});
