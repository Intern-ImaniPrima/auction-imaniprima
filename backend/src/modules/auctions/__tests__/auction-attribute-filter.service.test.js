jest.mock('../../../config/prisma', () => ({ categoryAttribute: { findMany: jest.fn() } }));
const prisma = require('../../../config/prisma');
const {
  buildRequestedAttributeFilterConditions,
  applyServiceRequestFilters
} = require('../auction-attribute-filter.service');
const attribute = {
  id: 'attribute',
  categoryId: 'category',
  label: 'Generic attribute',
  isFilterable: true,
  attributeType: { valueType: 'TEXT' }
};
const query = (filter) => ({
  serviceRequestCategoryId: 'category',
  requestedAttributeFilters: [{ categoryAttributeId: 'attribute', ...filter }]
});

beforeEach(() => {
  jest.clearAllMocks();
  prisma.categoryAttribute.findMany.mockResolvedValue([attribute]);
});

it('does not query attributes when no filter was supplied', async () => {
  expect(await buildRequestedAttributeFilterConditions({})).toEqual([]);
  expect(prisma.categoryAttribute.findMany).not.toHaveBeenCalled();
});

it.each([
  ['NUMBER', { min: 2, max: 8 }, { normalizedNumber: { gte: 2, lte: 8 } }],
  ['NUMBER', { number: 0 }, { normalizedNumber: { equals: 0 } }],
  ['NUMBER', { value: '12.5' }, { normalizedNumber: { equals: 12.5 } }],
  ['BOOLEAN', { boolean: false }, { normalizedBoolean: false }],
  ['BOOLEAN', { value: 'false' }, { normalizedBoolean: false }],
  ['BOOLEAN', { value: 'true' }, { normalizedBoolean: true }],
  [
    'SINGLE_SELECT',
    { value: 'MEETING_ROOM' },
    { normalizedText: { equals: 'MEETING_ROOM', mode: 'insensitive' } }
  ],
  ['TEXT', { value: '  Jakarta  ' }, { normalizedText: { contains: 'Jakarta', mode: 'insensitive' } }],
  ['LOCATION', { text: 'Jakarta' }, { normalizedText: { contains: 'Jakarta', mode: 'insensitive' } }],
  ['DIMENSION', { value: '5 x 8' }, { normalizedText: { contains: '5 x 8', mode: 'insensitive' } }]
])('preserves %s requested-attribute filters: %j', async (valueType, filter, condition) => {
  prisma.categoryAttribute.findMany.mockResolvedValue([
    { ...attribute, attributeType: { valueType }, options: { values: ['MEETING_ROOM', 'STUDIO'] } }
  ]);
  expect(await buildRequestedAttributeFilterConditions(query(filter))).toEqual([
    {
      serviceRequest: {
        is: { requestedAttributeValues: { some: { categoryAttributeId: 'attribute', ...condition } } }
      }
    }
  ]);
  expect(prisma.categoryAttribute.findMany).toHaveBeenCalledWith({
    where: { id: { in: ['attribute'] }, isActive: true },
    include: { attributeType: true }
  });
});

it.each([
  ['NUMBER', {}, 'Numeric filter value is required for "Generic attribute"'],
  ['NUMBER', { value: 'invalid' }, 'Numeric requested attribute filter must be a valid number'],
  ['BOOLEAN', { value: 'invalid' }, 'Boolean requested attribute filter must be true or false'],
  ['TEXT', { value: ' ' }, 'Filter value is required for "Generic attribute"'],
  [
    'SINGLE_SELECT',
    { value: 'NOT_ALLOWED' },
    'Filter value for "Generic attribute" is not one of the allowed options'
  ]
])('retains boundary messages for %s %j', async (valueType, filter, message) => {
  prisma.categoryAttribute.findMany.mockResolvedValue([
    { ...attribute, attributeType: { valueType }, options: { values: ['MEETING_ROOM'] } }
  ]);
  await expect(buildRequestedAttributeFilterConditions(query(filter))).rejects.toMatchObject({
    statusCode: 400,
    message
  });
});

it('rejects a missing category and duplicate IDs before database work', async () => {
  await expect(
    buildRequestedAttributeFilterConditions({
      requestedAttributeFilters: query({ value: 'x' }).requestedAttributeFilters
    })
  ).rejects.toMatchObject({
    statusCode: 400,
    message: 'serviceRequestCategoryId is required when filtering by requested attributes'
  });
  const duplicates = query({ value: 'x' });
  duplicates.requestedAttributeFilters.push({ categoryAttributeId: 'attribute', value: 'y' });
  await expect(buildRequestedAttributeFilterConditions(duplicates)).rejects.toMatchObject({
    statusCode: 400,
    message: 'Duplicate requested attribute filters are not allowed'
  });
  expect(prisma.categoryAttribute.findMany).not.toHaveBeenCalled();
});

it.each([
  [[], 404, 'Category attribute not found'],
  [
    [{ ...attribute, categoryId: 'other' }],
    400,
    'Category attribute does not belong to the selected service request category'
  ],
  [[{ ...attribute, isFilterable: false }], 400, 'Attribute "Generic attribute" is not filterable']
])('rejects missing, cross-category or non-filterable slots', async (attributes, statusCode, message) => {
  prisma.categoryAttribute.findMany.mockResolvedValue(attributes);
  await expect(buildRequestedAttributeFilterConditions(query({ value: 'x' }))).rejects.toMatchObject({
    statusCode,
    message
  });
});

it('retains participant and existing AND predicates when applying filters', () => {
  const where = { creatorId: 'buyer', AND: [{ status: 'OPEN' }] };
  const condition = {
    serviceRequest: { is: { requestedAttributeValues: { some: { categoryAttributeId: 'attribute' } } } }
  };
  applyServiceRequestFilters(where, { serviceRequestCategoryId: 'category' }, [condition]);
  expect(where).toEqual({
    creatorId: 'buyer',
    serviceRequest: { is: { categoryId: 'category' } },
    AND: [{ status: 'OPEN' }, condition]
  });
});
