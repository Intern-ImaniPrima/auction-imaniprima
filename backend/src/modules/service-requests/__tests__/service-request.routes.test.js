const mockAuthState = {
  userId: '11111111-1111-4111-8111-111111111111',
  roles: ['BUYER'],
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

jest.mock('../service-request.service', () => ({
  cancel: jest.fn(),
  create: jest.fn(),
  getById: jest.fn(),
  list: jest.fn(),
  listMine: jest.fn(),
  open: jest.fn(),
  update: jest.fn()
}));

jest.mock('../buyer-request-workspace.service', () => ({
  list: jest.fn()
}));

const request = require('supertest');

const app = require('../../../app');
const { ASSET_TYPES } = require('../../../constants/assets');
const { SERVICE_REQUEST_STATUSES } = require('../../../constants/service-requests');
const buyerRequestWorkspaceService = require('../buyer-request-workspace.service');
const serviceRequestService = require('../service-request.service');

const serviceRequestId = '22222222-2222-4222-8222-222222222222';
const categoryId = '33333333-3333-4333-8333-333333333333';
const categoryAttributeId = '44444444-4444-4444-8444-444444444444';

function createServiceRequest(overrides = {}) {
  return {
    id: serviceRequestId,
    buyerId: mockAuthState.userId,
    requestType: ASSET_TYPES.COURIER_SERVICE,
    title: 'Secure document delivery request',
    description: 'Need sealed document delivery service',
    originLocation: 'Jakarta',
    destinationLocation: 'Bandung',
    startAt: '2030-07-02T01:00:00.000Z',
    endAt: '2030-07-02T03:00:00.000Z',
    maxBudget: 150000,
    currency: 'IDR',
    status: SERVICE_REQUEST_STATUSES.DRAFT,
    metadata: null,
    openedAt: null,
    cancelledAt: null,
    closedAt: null,
    createdAt: '2026-07-01T00:00:00.000Z',
    updatedAt: '2026-07-01T00:00:00.000Z',
    buyer: null,
    ...overrides
  };
}

describe('Service request routes', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockAuthState.userId = '11111111-1111-4111-8111-111111111111';
    mockAuthState.roles = ['BUYER'];
    mockAuthState.verificationStatus = 'VERIFIED';
  });

  it('creates service request for buyer users', async () => {
    serviceRequestService.create.mockResolvedValue(createServiceRequest());

    const response = await request(app).post('/api/v1/service-requests').send({
      requestType: ASSET_TYPES.COURIER_SERVICE,
      title: 'Secure document delivery request',
      description: 'Need sealed document delivery service',
      originLocation: 'Jakarta',
      destinationLocation: 'Bandung',
      startAt: '2030-07-02T01:00:00.000Z',
      endAt: '2030-07-02T03:00:00.000Z',
      maxBudget: 150000,
      currency: 'idr',
      status: SERVICE_REQUEST_STATUSES.DRAFT
    });

    expect(response.status).toBe(201);
    expect(response.body.message).toBe('Service request created successfully');
    expect(serviceRequestService.create).toHaveBeenCalledWith(
      {
        userId: mockAuthState.userId,
        roles: mockAuthState.roles
      },
      expect.objectContaining({
        roles: ['BUYER']
      }),
      expect.objectContaining({
        requestType: ASSET_TYPES.COURIER_SERVICE,
        currency: 'IDR',
        startAt: expect.any(Date),
        endAt: expect.any(Date)
      })
    );
  });

  it('blocks non-buyer users from creating service request', async () => {
    mockAuthState.roles = ['VENDOR'];

    const response = await request(app).post('/api/v1/service-requests').send({
      requestType: ASSET_TYPES.COURIER_SERVICE,
      title: 'Secure document delivery request',
      startAt: '2030-07-02T01:00:00.000Z',
      endAt: '2030-07-02T03:00:00.000Z'
    });

    expect(response.status).toBe(403);
    expect(response.body.message).toBe('Akun Anda tidak memiliki akses untuk tindakan ini.');
    expect(serviceRequestService.create).not.toHaveBeenCalled();
  });

  it('preserves the state-aware category error from the service for OPEN creation', async () => {
    const HttpError = require('../../../utils/http-error');
    serviceRequestService.create.mockRejectedValueOnce(
      new HttpError(400, 'Pilih kategori layanan sebelum membuka atau menerbitkan kebutuhan.')
    );
    const response = await request(app).post('/api/v1/service-requests').send({
      requestType: 'OTHER',
      title: 'Meeting requirement',
      startAt: '2099-10-20T02:00:00Z',
      endAt: '2099-10-20T05:00:00Z',
      status: 'OPEN'
    });
    expect(response.status).toBe(400);
    expect(JSON.stringify(response.body)).toContain(
      'Pilih kategori layanan sebelum membuka atau menerbitkan kebutuhan.'
    );
    expect(serviceRequestService.create).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      expect.objectContaining({ status: 'OPEN' })
    );
  });

  it('accepts category and requested attribute values when creating service request', async () => {
    serviceRequestService.create.mockResolvedValue(
      createServiceRequest({
        categoryId,
        requestedAttributeValues: []
      })
    );

    const response = await request(app)
      .post('/api/v1/service-requests')
      .send({
        categoryId,
        requestType: ASSET_TYPES.COURIER_SERVICE,
        title: 'Equipment rental request',
        startAt: '2030-07-02T01:00:00.000Z',
        endAt: '2030-07-02T03:00:00.000Z',
        requestedAttributeValues: [
          {
            categoryAttributeId,
            value: 25
          }
        ]
      });

    expect(response.status).toBe(201);
    expect(serviceRequestService.create).toHaveBeenCalledWith(
      expect.any(Object),
      expect.any(Object),
      expect.objectContaining({
        categoryId,
        requestedAttributeValues: [
          {
            categoryAttributeId,
            value: 25
          }
        ]
      })
    );
  });

  it('rejects invalid service request date range', async () => {
    const response = await request(app).post('/api/v1/service-requests').send({
      requestType: ASSET_TYPES.COURIER_SERVICE,
      title: 'Secure document delivery request',
      startAt: '2030-07-02T03:00:00.000Z',
      endAt: '2030-07-02T01:00:00.000Z'
    });

    expect(response.status).toBe(400);
    expect(response.body.message).toBe('Periksa kembali isian Anda.');
    expect(serviceRequestService.create).not.toHaveBeenCalled();
  });

  it('lists service requests for vendor users with parsed query values', async () => {
    mockAuthState.roles = ['VENDOR'];
    serviceRequestService.list.mockResolvedValue({
      items: [
        createServiceRequest({
          status: SERVICE_REQUEST_STATUSES.OPEN
        })
      ],
      meta: {
        page: 2,
        limit: 5,
        total: 6,
        totalPages: 2
      }
    });

    const response = await request(app).get(
      `/api/v1/service-requests?status=${SERVICE_REQUEST_STATUSES.OPEN}&requestType=${ASSET_TYPES.COURIER_SERVICE}&categoryId=${categoryId}&page=2&limit=5`
    );

    expect(response.status).toBe(200);
    expect(response.body.message).toBe('Service requests retrieved successfully');
    expect(serviceRequestService.list).toHaveBeenCalledWith(
      {
        status: SERVICE_REQUEST_STATUSES.OPEN,
        requestType: ASSET_TYPES.COURIER_SERVICE,
        categoryId,
        page: 2,
        limit: 5
      },
      {
        userId: mockAuthState.userId,
        roles: mockAuthState.roles
      }
    );
  });

  it('lists own service requests for buyer users', async () => {
    serviceRequestService.listMine.mockResolvedValue({
      items: [createServiceRequest()],
      meta: {
        page: 1,
        limit: 20,
        total: 1,
        totalPages: 1
      }
    });

    const response = await request(app).get('/api/v1/service-requests/me');

    expect(response.status).toBe(200);
    expect(response.body.message).toBe('My service requests retrieved successfully');
    expect(serviceRequestService.listMine).toHaveBeenCalledWith(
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

  it('lists the buyer request workspace with parsed filters and pagination', async () => {
    buyerRequestWorkspaceService.list.mockResolvedValue({
      items: [createServiceRequest()],
      meta: { page: 2, limit: 6, total: 7, totalPages: 2 },
      facets: { all: 7, active: 4, drafts: 2, bidding: 3, selected: 1, completed: 1 }
    });

    const response = await request(app).get(
      `/api/v1/service-requests/me/workspace?q=venue&statusGroup=SELECTED&categoryId=${categoryId}&sort=BUDGET_DESC&page=2&limit=6`
    );

    expect(response.status).toBe(200);
    expect(response.body.message).toBe('Buyer request workspace retrieved successfully');
    expect(buyerRequestWorkspaceService.list).toHaveBeenCalledWith(
      {
        userId: mockAuthState.userId,
        roles: mockAuthState.roles
      },
      {
        q: 'venue',
        statusGroup: 'SELECTED',
        categoryId,
        sort: 'BUDGET_DESC',
        page: 2,
        limit: 6
      }
    );
  });

  it('retrieves service request detail', async () => {
    serviceRequestService.getById.mockResolvedValue(createServiceRequest());

    const response = await request(app).get(`/api/v1/service-requests/${serviceRequestId}`);

    expect(response.status).toBe(200);
    expect(response.body.message).toBe('Service request retrieved successfully');
    expect(serviceRequestService.getById).toHaveBeenCalledWith(serviceRequestId, {
      userId: mockAuthState.userId,
      roles: mockAuthState.roles
    });
  });

  it('updates service request', async () => {
    serviceRequestService.update.mockResolvedValue(
      createServiceRequest({
        title: 'Updated delivery request'
      })
    );

    const response = await request(app).patch(`/api/v1/service-requests/${serviceRequestId}`).send({
      title: 'Updated delivery request'
    });

    expect(response.status).toBe(200);
    expect(response.body.message).toBe('Service request updated successfully');
    expect(serviceRequestService.update).toHaveBeenCalledWith(
      serviceRequestId,
      {
        userId: mockAuthState.userId,
        roles: mockAuthState.roles
      },
      expect.objectContaining({
        id: mockAuthState.userId,
        roles: mockAuthState.roles,
        verificationStatus: 'VERIFIED'
      }),
      {
        title: 'Updated delivery request'
      }
    );
  });

  it('opens service request', async () => {
    serviceRequestService.open.mockResolvedValue(
      createServiceRequest({
        status: SERVICE_REQUEST_STATUSES.OPEN,
        openedAt: '2026-07-01T01:00:00.000Z'
      })
    );

    const response = await request(app).patch(`/api/v1/service-requests/${serviceRequestId}/open`);

    expect(response.status).toBe(200);
    expect(response.body.message).toBe('Service request opened successfully');
    expect(serviceRequestService.open).toHaveBeenCalledWith(
      serviceRequestId,
      {
        userId: mockAuthState.userId,
        roles: mockAuthState.roles
      },
      expect.objectContaining({
        id: mockAuthState.userId,
        roles: mockAuthState.roles,
        verificationStatus: 'VERIFIED'
      })
    );
  });

  it('cancels service request', async () => {
    serviceRequestService.cancel.mockResolvedValue(
      createServiceRequest({
        status: SERVICE_REQUEST_STATUSES.CANCELLED,
        cancelledAt: '2026-07-01T01:00:00.000Z'
      })
    );

    const response = await request(app).patch(`/api/v1/service-requests/${serviceRequestId}/cancel`);

    expect(response.status).toBe(200);
    expect(response.body.message).toBe('Service request cancelled successfully');
    expect(serviceRequestService.cancel).toHaveBeenCalledWith(serviceRequestId, {
      userId: mockAuthState.userId,
      roles: mockAuthState.roles
    });
  });
});
