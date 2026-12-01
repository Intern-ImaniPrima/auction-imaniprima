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

jest.mock('../availability.service', () => ({
  cancel: jest.fn(),
  create: jest.fn(),
  list: jest.fn(),
  update: jest.fn()
}));

const request = require('supertest');

const app = require('../../../app');
const { AVAILABILITY_STATUSES } = require('../../../constants/assets');
const availabilityService = require('../availability.service');

const assetId = '22222222-2222-4222-8222-222222222222';
const availabilityId = '33333333-3333-4333-8333-333333333333';

function createAvailability(overrides = {}) {
  return {
    id: availabilityId,
    assetId,
    status: AVAILABILITY_STATUSES.AVAILABLE,
    startAt: '2026-07-02T01:00:00.000Z',
    endAt: '2026-07-02T03:00:00.000Z',
    priceAmount: 100000,
    currency: 'IDR',
    notes: null,
    createdAt: '2026-07-01T00:00:00.000Z',
    updatedAt: '2026-07-01T00:00:00.000Z',
    ...overrides
  };
}

describe('Availability routes', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockAuthState.userId = '11111111-1111-4111-8111-111111111111';
    mockAuthState.roles = ['VENDOR'];
    mockAuthState.verificationStatus = 'VERIFIED';
  });

  it.each(['RESERVED', 'CANCELLED'])(
    'rejects manual PATCH status %s at the HTTP boundary',
    async (status) => {
      const response = await request(app)
        .patch(`/api/v1/assets/${assetId}/availabilities/${availabilityId}`)
        .send({ status });
      expect(response.status).toBe(400);
      expect(availabilityService.update).not.toHaveBeenCalled();
    }
  );

  it('creates availability for vendor users', async () => {
    availabilityService.create.mockResolvedValue(createAvailability());

    const response = await request(app).post(`/api/v1/assets/${assetId}/availabilities`).send({
      startAt: '2026-07-02T01:00:00.000Z',
      endAt: '2026-07-02T03:00:00.000Z',
      priceAmount: 100000,
      currency: 'idr'
    });

    expect(response.status).toBe(201);
    expect(response.body.message).toBe('Availability created successfully');
    expect(availabilityService.create).toHaveBeenCalledWith(
      assetId,
      {
        userId: mockAuthState.userId,
        roles: mockAuthState.roles
      },
      expect.objectContaining({
        verificationStatus: 'VERIFIED'
      }),
      expect.objectContaining({
        currency: 'IDR',
        priceAmount: 100000
      })
    );
  });

  it('rejects availability when end time is before start time', async () => {
    const response = await request(app).post(`/api/v1/assets/${assetId}/availabilities`).send({
      startAt: '2026-07-02T03:00:00.000Z',
      endAt: '2026-07-02T01:00:00.000Z'
    });

    expect(response.status).toBe(400);
    expect(response.body.message).toBe('Periksa kembali isian Anda.');
    expect(availabilityService.create).not.toHaveBeenCalled();
  });

  it('lists availabilities with parsed query values', async () => {
    availabilityService.list.mockResolvedValue({
      items: [createAvailability()],
      meta: {
        page: 1,
        limit: 10,
        total: 1,
        totalPages: 1
      }
    });

    const response = await request(app).get(
      `/api/v1/assets/${assetId}/availabilities?status=${AVAILABILITY_STATUSES.AVAILABLE}&limit=10`
    );

    expect(response.status).toBe(200);
    expect(response.body.message).toBe('Availabilities retrieved successfully');
    expect(availabilityService.list).toHaveBeenCalledWith(
      assetId,
      {
        userId: mockAuthState.userId,
        roles: mockAuthState.roles
      },
      {
        status: AVAILABILITY_STATUSES.AVAILABLE,
        page: 1,
        limit: 10
      }
    );
  });

  it('cancels an availability', async () => {
    availabilityService.cancel.mockResolvedValue(
      createAvailability({
        status: AVAILABILITY_STATUSES.CANCELLED
      })
    );

    const response = await request(app).patch(
      `/api/v1/assets/${assetId}/availabilities/${availabilityId}/cancel`
    );

    expect(response.status).toBe(200);
    expect(response.body.message).toBe('Availability cancelled successfully');
    expect(availabilityService.cancel).toHaveBeenCalledWith(assetId, availabilityId, {
      userId: mockAuthState.userId,
      roles: mockAuthState.roles
    });
  });
});
