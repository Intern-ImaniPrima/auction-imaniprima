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

jest.mock('../category.service', () => ({
  archive: jest.fn(),
  create: jest.fn(),
  createAttribute: jest.fn(),
  getById: jest.fn(),
  list: jest.fn(),
  listAttributes: jest.fn(),
  removeAttribute: jest.fn(),
  update: jest.fn(),
  updateAttribute: jest.fn()
}));

const request = require('supertest');

const app = require('../../../app');
const categoryService = require('../category.service');

const categoryId = '22222222-2222-4222-8222-222222222222';
const attributeId = '33333333-3333-4333-8333-333333333333';
const attributeTypeId = '44444444-4444-4444-8444-444444444444';

function createCategory(overrides = {}) {
  return {
    id: categoryId,
    name: 'Venue Rental',
    slug: 'venue-rental',
    description: 'Venue rental category',
    durationUnit: 'day',
    status: 'ACTIVE',
    attributes: [],
    ...overrides
  };
}

function createCategoryAttribute(overrides = {}) {
  return {
    id: attributeId,
    categoryId,
    attributeTypeId,
    label: 'Room Capacity',
    isRequired: true,
    isFilterable: true,
    options: null,
    validation: null,
    sortOrder: 0,
    isActive: true,
    ...overrides
  };
}

describe('Category routes', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockAuthState.roles = ['ADMIN'];
  });

  it('creates a category for admins', async () => {
    categoryService.create.mockResolvedValue(createCategory());

    const response = await request(app).post('/api/v1/categories').send({
      name: 'Venue Rental',
      durationUnit: 'day'
    });

    expect(response.status).toBe(201);
    expect(response.body.message).toBe('Category created successfully');
    expect(categoryService.create).toHaveBeenCalledWith(
      {
        userId: mockAuthState.userId,
        roles: mockAuthState.roles
      },
      expect.objectContaining({
        name: 'Venue Rental',
        durationUnit: 'day'
      })
    );
  });

  it('blocks non-admin users from creating categories', async () => {
    mockAuthState.roles = ['BUYER'];

    const response = await request(app).post('/api/v1/categories').send({
      name: 'Venue Rental',
      durationUnit: 'day'
    });

    expect(response.status).toBe(403);
    expect(categoryService.create).not.toHaveBeenCalled();
  });

  it('rejects a category pricing unit that the booking engine cannot calculate', async () => {
    const response = await request(app).post('/api/v1/categories').send({
      name: 'Unsupported Pricing Category',
      durationUnit: 'event'
    });

    expect(response.status).toBe(400);
    expect(response.body.message).toBe('Periksa kembali isian Anda.');
    expect(categoryService.create).not.toHaveBeenCalled();
  });

  it('lists categories with parsed query values', async () => {
    categoryService.list.mockResolvedValue({
      items: [createCategory()],
      meta: {
        page: 2,
        limit: 5,
        total: 6,
        totalPages: 2
      }
    });

    const response = await request(app).get('/api/v1/categories?includeAttributes=true&page=2&limit=5');

    expect(response.status).toBe(200);
    expect(categoryService.list).toHaveBeenCalledWith(
      {
        includeAttributes: true,
        page: 2,
        limit: 5
      },
      {
        userId: mockAuthState.userId,
        roles: mockAuthState.roles
      }
    );
  });

  it('creates a category attribute', async () => {
    categoryService.createAttribute.mockResolvedValue(createCategoryAttribute());

    const response = await request(app)
      .post(`/api/v1/categories/${categoryId}/attributes`)
      .send({
        attributeTypeId,
        label: 'Room Capacity',
        isRequired: true,
        isFilterable: true,
        validation: {
          min: 1
        }
      });

    expect(response.status).toBe(201);
    expect(response.body.message).toBe('Category attribute created successfully');
    expect(categoryService.createAttribute).toHaveBeenCalledWith(
      categoryId,
      {
        userId: mockAuthState.userId,
        roles: mockAuthState.roles
      },
      expect.objectContaining({
        attributeTypeId,
        label: 'Room Capacity',
        isRequired: true,
        isFilterable: true
      })
    );
  });

  it('updates a category attribute', async () => {
    categoryService.updateAttribute.mockResolvedValue(
      createCategoryAttribute({
        isActive: false
      })
    );

    const response = await request(app)
      .patch(`/api/v1/categories/${categoryId}/attributes/${attributeId}`)
      .send({
        isActive: false
      });

    expect(response.status).toBe(200);
    expect(categoryService.updateAttribute).toHaveBeenCalledWith(
      categoryId,
      attributeId,
      {
        userId: mockAuthState.userId,
        roles: mockAuthState.roles
      },
      {
        isActive: false
      }
    );
    expect(response.body.data.isActive).toBe(false);
  });
});
