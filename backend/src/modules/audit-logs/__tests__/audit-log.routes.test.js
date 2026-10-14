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
      roles: mockAuthState.roles,
      verificationStatus: 'VERIFIED'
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

jest.mock('../audit-log.service', () => ({
  getById: jest.fn(),
  list: jest.fn(),
  sanitizeValue: jest.fn((value) => value)
}));

const request = require('supertest');

const app = require('../../../app');
const auditLogService = require('../audit-log.service');

const auditLogId = '22222222-2222-4222-8222-222222222222';

function createAuditLog(overrides = {}) {
  return {
    id: auditLogId,
    actorId: mockAuthState.userId,
    actorRole: 'ADMIN',
    action: 'AUCTION_CLOSE',
    entityType: 'AUCTION',
    entityId: '33333333-3333-4333-8333-333333333333',
    statusCode: 200,
    ipAddress: '127.0.0.1',
    userAgent: 'supertest',
    metadata: null,
    createdAt: '2026-07-08T00:00:00.000Z',
    actor: null,
    ...overrides
  };
}

describe('Audit log routes', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockAuthState.roles = ['ADMIN'];
  });

  it('lists audit logs for admin users', async () => {
    auditLogService.list.mockResolvedValue({
      items: [createAuditLog()],
      meta: {
        page: 1,
        limit: 20,
        total: 1,
        totalPages: 1
      }
    });

    const response = await request(app).get('/api/v1/audit-logs?action=AUCTION_CLOSE');

    expect(response.status).toBe(200);
    expect(response.body.success).toBe(true);
    expect(response.body.data.items[0].action).toBe('AUCTION_CLOSE');
    expect(auditLogService.list).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'AUCTION_CLOSE'
      })
    );
  });

  it('gets an audit log by id', async () => {
    auditLogService.getById.mockResolvedValue(createAuditLog());

    const response = await request(app).get(`/api/v1/audit-logs/${auditLogId}`);

    expect(response.status).toBe(200);
    expect(response.body.data.id).toBe(auditLogId);
    expect(auditLogService.getById).toHaveBeenCalledWith(auditLogId);
  });

  it('rejects non-admin users', async () => {
    mockAuthState.roles = ['BUYER'];

    const response = await request(app).get('/api/v1/audit-logs');

    expect(response.status).toBe(403);
    expect(auditLogService.list).not.toHaveBeenCalled();
  });
});
