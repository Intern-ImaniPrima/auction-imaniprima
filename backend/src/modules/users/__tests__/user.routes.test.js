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

jest.mock('../user.service', () => ({
  getActivitySummary: jest.fn(),
  getById: jest.fn(),
  getMe: jest.fn(),
  list: jest.fn(),
  listAuditLogs: jest.fn(),
  updateMe: jest.fn(),
  updateRoles: jest.fn(),
  updateStatus: jest.fn()
}));

const request = require('supertest');

const app = require('../../../app');
const ROLES = require('../../../constants/roles');
const { USER_STATUSES, USER_VERIFICATION_STATUSES } = require('../../../constants/users');
const userService = require('../user.service');

const userId = '22222222-2222-4222-8222-222222222222';

function createUser(overrides = {}) {
  return {
    id: userId,
    name: 'Vendor User',
    email: 'vendor@example.com',
    phone: '+6281234567890',
    emailVerifiedAt: '2026-07-01T00:00:00.000Z',
    verificationStatus: USER_VERIFICATION_STATUSES.VERIFIED,
    status: USER_STATUSES.ACTIVE,
    roles: [ROLES.VENDOR],
    createdAt: '2026-07-01T00:00:00.000Z',
    ...overrides
  };
}

function createAuditLog(overrides = {}) {
  return {
    id: '99999999-9999-4999-8999-999999999999',
    actorId: userId,
    actorRole: ROLES.ADMIN,
    action: 'USER_ROLES',
    entityType: 'USER',
    entityId: userId,
    statusCode: 200,
    ipAddress: '127.0.0.1',
    userAgent: 'jest',
    metadata: null,
    createdAt: '2026-07-01T00:00:00.000Z',
    actor: null,
    ...overrides
  };
}

describe('User routes', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockAuthState.userId = '11111111-1111-4111-8111-111111111111';
    mockAuthState.roles = [ROLES.BUYER];
  });

  it('retrieves current user profile', async () => {
    userService.getMe.mockResolvedValue(createUser({ id: mockAuthState.userId, roles: [ROLES.BUYER] }));

    const response = await request(app).get('/api/v1/users/me');

    expect(response.status).toBe(200);
    expect(response.body.message).toBe('Current user retrieved successfully');
    expect(userService.getMe).toHaveBeenCalledWith({
      userId: mockAuthState.userId,
      roles: mockAuthState.roles
    });
  });

  it('updates current user profile', async () => {
    userService.updateMe.mockResolvedValue(
      createUser({
        id: mockAuthState.userId,
        name: 'Updated Buyer',
        phone: null,
        roles: [ROLES.BUYER]
      })
    );

    const response = await request(app).patch('/api/v1/users/me').send({
      name: ' Updated Buyer ',
      phone: null
    });

    expect(response.status).toBe(200);
    expect(response.body.message).toBe('Current user updated successfully');
    expect(userService.updateMe).toHaveBeenCalledWith(
      {
        userId: mockAuthState.userId,
        roles: mockAuthState.roles
      },
      {
        name: 'Updated Buyer',
        phone: null
      }
    );
  });

  it('rejects empty profile update payload', async () => {
    const response = await request(app).patch('/api/v1/users/me').send({});

    expect(response.status).toBe(400);
    expect(response.body.message).toBe('Periksa kembali isian Anda.');
    expect(userService.updateMe).not.toHaveBeenCalled();
  });

  it('blocks non-admin users from listing all users', async () => {
    const response = await request(app).get('/api/v1/users');

    expect(response.status).toBe(403);
    expect(response.body.message).toBe('Akun Anda tidak memiliki akses untuk tindakan ini.');
    expect(userService.list).not.toHaveBeenCalled();
  });

  it('lists users for admin with parsed filters', async () => {
    mockAuthState.roles = [ROLES.ADMIN];
    userService.list.mockResolvedValue({
      items: [createUser()],
      meta: {
        page: 2,
        limit: 5,
        total: 6,
        totalPages: 2
      }
    });

    const response = await request(app).get(
      `/api/v1/users?role=${ROLES.VENDOR}&status=${USER_STATUSES.ACTIVE}&verificationStatus=${USER_VERIFICATION_STATUSES.VERIFIED}&search=vendor&page=2&limit=5`
    );

    expect(response.status).toBe(200);
    expect(response.body.message).toBe('Users retrieved successfully');
    expect(userService.list).toHaveBeenCalledWith({
      role: ROLES.VENDOR,
      status: USER_STATUSES.ACTIVE,
      verificationStatus: USER_VERIFICATION_STATUSES.VERIFIED,
      search: 'vendor',
      page: 2,
      limit: 5
    });
  });

  it('retrieves user detail for admin', async () => {
    mockAuthState.roles = [ROLES.ADMIN];
    userService.getById.mockResolvedValue(createUser());

    const response = await request(app).get(`/api/v1/users/${userId}`);

    expect(response.status).toBe(200);
    expect(response.body.message).toBe('User retrieved successfully');
    expect(userService.getById).toHaveBeenCalledWith(userId);
  });

  it('retrieves user activity summary for admin', async () => {
    mockAuthState.roles = [ROLES.ADMIN];
    userService.getActivitySummary.mockResolvedValue({
      userId,
      assets: {
        owned: 2
      },
      auctions: {
        bidsSubmitted: 3,
        ordersAsBuyer: 1,
        ordersAsVendor: 4
      },
      rentals: {
        ordersAsBuyer: 2,
        ordersAsVendor: 5
      },
      serviceRequests: {
        created: 1
      },
      wallet: {
        payments: 6,
        transactions: 7
      },
      verification: {
        requests: 1
      },
      notifications: {
        unread: 8
      },
      audit: {
        actions: 9
      }
    });

    const response = await request(app).get(`/api/v1/users/${userId}/activity`);

    expect(response.status).toBe(200);
    expect(response.body.message).toBe('User activity summary retrieved successfully');
    expect(response.body.data.userId).toBe(userId);
    expect(userService.getActivitySummary).toHaveBeenCalledWith(userId);
  });

  it('lists user audit logs for admin with parsed filters', async () => {
    mockAuthState.roles = [ROLES.ADMIN];
    userService.listAuditLogs.mockResolvedValue({
      items: [createAuditLog()],
      meta: {
        page: 2,
        limit: 5,
        total: 6,
        totalPages: 2
      }
    });

    const response = await request(app).get(
      `/api/v1/users/${userId}/audit-logs?relation=entity&action=USER_ROLES&from=2026-07-01T00:00:00.000Z&to=2026-07-02T00:00:00.000Z&page=2&limit=5`
    );

    expect(response.status).toBe(200);
    expect(response.body.message).toBe('User audit logs retrieved successfully');
    expect(response.body.data.items).toHaveLength(1);
    expect(userService.listAuditLogs).toHaveBeenCalledWith(userId, {
      relation: 'entity',
      action: 'USER_ROLES',
      from: new Date('2026-07-01T00:00:00.000Z'),
      to: new Date('2026-07-02T00:00:00.000Z'),
      page: 2,
      limit: 5
    });
  });

  it('updates user status for admin', async () => {
    mockAuthState.roles = [ROLES.ADMIN];
    userService.updateStatus.mockResolvedValue(
      createUser({
        status: USER_STATUSES.SUSPENDED
      })
    );

    const response = await request(app).patch(`/api/v1/users/${userId}/status`).send({
      status: USER_STATUSES.SUSPENDED
    });

    expect(response.status).toBe(200);
    expect(response.body.message).toBe('User status updated successfully');
    expect(userService.updateStatus).toHaveBeenCalledWith(
      userId,
      {
        userId: mockAuthState.userId,
        roles: mockAuthState.roles
      },
      {
        status: USER_STATUSES.SUSPENDED
      }
    );
  });

  it('updates user roles for admin', async () => {
    mockAuthState.roles = [ROLES.ADMIN];
    userService.updateRoles.mockResolvedValue(
      createUser({
        roles: [ROLES.VENDOR]
      })
    );

    const response = await request(app)
      .patch(`/api/v1/users/${userId}/roles`)
      .send({
        roles: [ROLES.VENDOR]
      });

    expect(response.status).toBe(200);
    expect(response.body.message).toBe('User roles updated successfully');
    expect(userService.updateRoles).toHaveBeenCalledWith(
      userId,
      {
        userId: mockAuthState.userId,
        roles: mockAuthState.roles
      },
      {
        roles: [ROLES.VENDOR]
      }
    );
  });

  it('rejects duplicate role update payloads', async () => {
    mockAuthState.roles = [ROLES.ADMIN];

    const response = await request(app)
      .patch(`/api/v1/users/${userId}/roles`)
      .send({
        roles: [ROLES.BUYER, ROLES.BUYER]
      });

    expect(response.status).toBe(400);
    expect(response.body.message).toBe('Periksa kembali isian Anda.');
    expect(userService.updateRoles).not.toHaveBeenCalled();
  });

  it('rejects merged Buyer and Seller account types at the HTTP boundary', async () => {
    mockAuthState.roles = [ROLES.ADMIN];
    const response = await request(app)
      .patch(`/api/v1/users/${userId}/roles`)
      .send({ roles: [ROLES.BUYER, ROLES.VENDOR] });
    expect(response.status).toBe(400);
    expect(userService.updateRoles).not.toHaveBeenCalled();
  });
});
