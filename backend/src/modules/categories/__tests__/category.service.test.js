jest.mock('../../../config/prisma', () => ({
  $transaction: jest.fn(),
  attributeType: {
    findUnique: jest.fn()
  },
  category: {
    count: jest.fn(),
    create: jest.fn(),
    findMany: jest.fn(),
    findUnique: jest.fn(),
    update: jest.fn()
  },
  categoryAttribute: {
    aggregate: jest.fn(),
    create: jest.fn(),
    delete: jest.fn(),
    findFirst: jest.fn(),
    findMany: jest.fn(),
    update: jest.fn()
  }
}));

jest.mock('../../audit-logs/audit-log.service', () => ({
  createSafely: jest.fn()
}));

const prisma = require('../../../config/prisma');
const { CATEGORY_STATUSES } = require('../../../constants/marketplace');
const ROLES = require('../../../constants/roles');
const auditLogService = require('../../audit-logs/audit-log.service');
const categoryService = require('../category.service');

const categoryId = '11111111-1111-4111-8111-111111111111';
const attributeTypeId = '22222222-2222-4222-8222-222222222222';
const attributeId = '33333333-3333-4333-8333-333333333333';

const adminAuth = {
  userId: '44444444-4444-4444-8444-444444444444',
  roles: [ROLES.ADMIN]
};

const buyerAuth = {
  userId: '55555555-5555-4555-8555-555555555555',
  roles: [ROLES.BUYER]
};

function createCategory(overrides = {}) {
  return {
    id: categoryId,
    name: 'Venue Rental',
    slug: 'venue-rental',
    description: 'Venue rental category',
    durationUnit: 'day',
    status: CATEGORY_STATUSES.ACTIVE,
    createdAt: new Date('2026-07-13T00:00:00.000Z'),
    updatedAt: new Date('2026-07-13T00:00:00.000Z'),
    attributes: [],
    ...overrides
  };
}

function createAttributeType(overrides = {}) {
  return {
    id: attributeTypeId,
    code: 'NUMERIC_SPEC',
    name: 'Numeric Spec',
    valueType: 'NUMBER',
    description: null,
    configSchema: null,
    isActive: true,
    createdAt: new Date('2026-07-13T00:00:00.000Z'),
    updatedAt: new Date('2026-07-13T00:00:00.000Z'),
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
    createdAt: new Date('2026-07-13T00:00:00.000Z'),
    updatedAt: new Date('2026-07-13T00:00:00.000Z'),
    attributeType: createAttributeType(),
    category: createCategory(),
    _count: {
      listingValues: 0,
      jobRequestValues: 0
    },
    ...overrides
  };
}

describe('Category service', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    prisma.$transaction.mockImplementation(async (operations) => Promise.all(operations));
  });

  it('creates categories with generated slug and audit log', async () => {
    prisma.category.findUnique.mockResolvedValue(null);
    prisma.category.create.mockResolvedValue(createCategory());

    const result = await categoryService.create(adminAuth, {
      name: 'Venue Rental',
      description: 'Venue rental category',
      durationUnit: 'day'
    });

    expect(prisma.category.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          name: 'Venue Rental',
          slug: 'venue-rental'
        })
      })
    );
    expect(auditLogService.createSafely).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'CATEGORY_CREATED',
        entityId: categoryId
      })
    );
    expect(result.slug).toBe('venue-rental');
  });

  it('forces non-admin category listing to active categories only', async () => {
    prisma.category.count.mockResolvedValue(1);
    prisma.category.findMany.mockResolvedValue([createCategory()]);

    await categoryService.list(
      {
        status: CATEGORY_STATUSES.ARCHIVED,
        includeAttributes: false,
        page: 1,
        limit: 20
      },
      buyerAuth
    );

    expect(prisma.category.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          status: CATEGORY_STATUSES.ACTIVE
        }
      })
    );
  });

  it('rejects duplicate category slugs', async () => {
    prisma.category.findUnique.mockResolvedValue(createCategory());

    await expect(
      categoryService.create(adminAuth, {
        name: 'Venue Rental',
        slug: 'venue-rental',
        durationUnit: 'day'
      })
    ).rejects.toMatchObject({
      statusCode: 409,
      message: 'Category slug already exists'
    });
  });

  it('creates category attributes with next sort order', async () => {
    prisma.category.findUnique.mockResolvedValue(createCategory());
    prisma.attributeType.findUnique.mockResolvedValue(createAttributeType());
    prisma.categoryAttribute.findFirst.mockResolvedValue(null);
    prisma.categoryAttribute.aggregate.mockResolvedValue({
      _max: {
        sortOrder: 2
      }
    });
    prisma.categoryAttribute.create.mockResolvedValue(
      createCategoryAttribute({
        sortOrder: 3
      })
    );

    const result = await categoryService.createAttribute(categoryId, adminAuth, {
      attributeTypeId,
      label: 'Room Capacity',
      isRequired: true,
      isFilterable: true
    });

    expect(prisma.categoryAttribute.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          categoryId,
          attributeTypeId,
          sortOrder: 3
        })
      })
    );
    expect(result.sortOrder).toBe(3);
  });

  it('validates single-select options before creating category attributes', async () => {
    prisma.category.findUnique.mockResolvedValue(createCategory());
    prisma.attributeType.findUnique.mockResolvedValue(
      createAttributeType({
        valueType: 'SINGLE_SELECT'
      })
    );

    await expect(
      categoryService.createAttribute(categoryId, adminAuth, {
        attributeTypeId,
        label: 'Condition',
        isRequired: false,
        isFilterable: true,
        options: {
          values: ['GOOD']
        }
      })
    ).rejects.toMatchObject({
      statusCode: 400,
      message: 'Single-select attributes require at least two options'
    });

    expect(prisma.categoryAttribute.create).not.toHaveBeenCalled();
  });

  it('rejects adding attributes to archived categories', async () => {
    prisma.category.findUnique.mockResolvedValue(
      createCategory({
        status: CATEGORY_STATUSES.ARCHIVED
      })
    );

    await expect(
      categoryService.createAttribute(categoryId, adminAuth, {
        attributeTypeId,
        label: 'Room Capacity',
        isRequired: true,
        isFilterable: true
      })
    ).rejects.toMatchObject({
      statusCode: 409,
      message: 'Archived category cannot receive new attributes'
    });

    expect(prisma.categoryAttribute.create).not.toHaveBeenCalled();
  });

  it('only lists active category attributes for non-admin users', async () => {
    prisma.category.findUnique.mockResolvedValue(createCategory());
    prisma.categoryAttribute.findMany.mockResolvedValue([createCategoryAttribute()]);

    const result = await categoryService.listAttributes(categoryId, buyerAuth);

    expect(prisma.categoryAttribute.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          categoryId,
          isActive: true
        }
      })
    );
    expect(result).toHaveLength(1);
  });

  it('deactivates a used category attribute without removing its values', async () => {
    prisma.categoryAttribute.findFirst.mockResolvedValue(
      createCategoryAttribute({
        _count: {
          listingValues: 2,
          jobRequestValues: 1
        }
      })
    );
    prisma.categoryAttribute.update.mockResolvedValue(
      createCategoryAttribute({
        isActive: false,
        _count: {
          listingValues: 2,
          jobRequestValues: 1
        }
      })
    );

    const result = await categoryService.updateAttribute(categoryId, attributeId, adminAuth, {
      isActive: false
    });

    expect(prisma.categoryAttribute.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: attributeId
        },
        data: {
          isActive: false
        }
      })
    );
    expect(prisma.categoryAttribute.delete).not.toHaveBeenCalled();
    expect(result.isActive).toBe(false);
    expect(result.usage.total).toBe(3);
  });

  it('rejects removing a category attribute that already has values', async () => {
    prisma.categoryAttribute.findFirst.mockResolvedValue(
      createCategoryAttribute({
        _count: {
          listingValues: 1,
          jobRequestValues: 0
        }
      })
    );

    await expect(categoryService.removeAttribute(categoryId, attributeId, adminAuth)).rejects.toMatchObject({
      statusCode: 409,
      message: 'Category attribute is already in use and must be deactivated instead'
    });

    expect(prisma.categoryAttribute.delete).not.toHaveBeenCalled();
  });

  it('removes an unused category attribute', async () => {
    prisma.categoryAttribute.findFirst.mockResolvedValue(createCategoryAttribute());
    prisma.categoryAttribute.delete.mockResolvedValue(createCategoryAttribute());

    const result = await categoryService.removeAttribute(categoryId, attributeId, adminAuth);

    expect(prisma.categoryAttribute.delete).toHaveBeenCalledWith({
      where: {
        id: attributeId
      }
    });
    expect(result).toEqual({
      removed: true,
      id: attributeId
    });
  });

  it('rejects invalid numeric constraints when updating an attribute', async () => {
    prisma.categoryAttribute.findFirst.mockResolvedValue(createCategoryAttribute());

    await expect(
      categoryService.updateAttribute(categoryId, attributeId, adminAuth, {
        validation: {
          min: 50,
          max: 10
        }
      })
    ).rejects.toMatchObject({
      statusCode: 400,
      message: 'Numeric validation min cannot be greater than max'
    });

    expect(prisma.categoryAttribute.update).not.toHaveBeenCalled();
  });

  it('translates explicit null options and validation to Prisma.DbNull when updating an attribute', async () => {
    const { Prisma } = require('@prisma/client');
    const existing = createCategoryAttribute({
      attributeType: createAttributeType({ valueType: 'NUMBER' }),
      validation: { min: 10, max: 100 }
    });
    prisma.categoryAttribute.findFirst.mockResolvedValue(existing);
    prisma.categoryAttribute.update.mockResolvedValue({ ...existing, options: null, validation: null });

    await categoryService.updateAttribute(categoryId, attributeId, adminAuth, {
      options: null,
      validation: null
    });

    expect(prisma.categoryAttribute.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: {
          options: Prisma.DbNull,
          validation: Prisma.DbNull
        }
      })
    );
  });
});
