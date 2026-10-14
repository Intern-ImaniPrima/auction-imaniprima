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

jest.mock('../attribute-type.service', () => ({
  list: jest.fn()
}));

const request = require('supertest');

const app = require('../../../app');
const attributeTypeService = require('../attribute-type.service');

describe('Attribute type routes', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockAuthState.roles = ['ADMIN'];
  });

  it('lists attribute types for admins', async () => {
    attributeTypeService.list.mockResolvedValue([
      {
        id: 'attribute-type-1',
        code: 'NUMERIC_SPEC',
        name: 'Numeric Spec',
        valueType: 'NUMBER',
        isActive: true
      }
    ]);

    const response = await request(app).get('/api/v1/attribute-types?isActive=true');

    expect(response.status).toBe(200);
    expect(response.body.message).toBe('Attribute types retrieved successfully');
    expect(attributeTypeService.list).toHaveBeenCalledWith({
      isActive: true
    });
  });

  it('blocks non-admin users from listing attribute types', async () => {
    mockAuthState.roles = ['BUYER'];

    const response = await request(app).get('/api/v1/attribute-types');

    expect(response.status).toBe(403);
    expect(attributeTypeService.list).not.toHaveBeenCalled();
  });
});
