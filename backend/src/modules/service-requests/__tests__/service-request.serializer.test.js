const { serializeServiceRequest } = require('../service-request.serializer');

describe('Service request serializer', () => {
  it('keeps inactive category attribute metadata on historical requested values', () => {
    const result = serializeServiceRequest({
      id: 'request-1',
      buyerId: 'buyer-1',
      categoryId: 'category-1',
      requestType: 'OTHER',
      title: 'Kebutuhan lama',
      description: null,
      originLocation: null,
      destinationLocation: null,
      startAt: new Date('2030-07-01T01:00:00.000Z'),
      endAt: new Date('2030-07-01T02:00:00.000Z'),
      maxBudget: null,
      currency: 'IDR',
      status: 'CLOSED',
      metadata: null,
      openedAt: null,
      cancelledAt: null,
      closedAt: new Date('2026-07-01T00:00:00.000Z'),
      createdAt: new Date('2026-06-01T00:00:00.000Z'),
      updatedAt: new Date('2026-07-01T00:00:00.000Z'),
      buyer: null,
      category: null,
      requestedAttributeValues: [
        {
          id: 'value-1',
          serviceRequestId: 'request-1',
          categoryAttributeId: 'attribute-1',
          value: 'LEGACY',
          normalizedText: 'LEGACY',
          normalizedNumber: null,
          normalizedBoolean: null,
          createdAt: new Date('2026-06-01T00:00:00.000Z'),
          updatedAt: new Date('2026-06-01T00:00:00.000Z'),
          categoryAttribute: {
            id: 'attribute-1',
            categoryId: 'category-1',
            attributeTypeId: 'type-1',
            label: 'Kebutuhan Lama',
            isRequired: false,
            isFilterable: false,
            isActive: false,
            options: null,
            validation: null,
            sortOrder: 3,
            attributeType: {
              id: 'type-1',
              code: 'TEXT_SPEC',
              name: 'Text Spec',
              valueType: 'TEXT'
            }
          }
        }
      ]
    });

    expect(result.requestedAttributeValues[0]).toMatchObject({
      value: 'LEGACY',
      categoryAttribute: {
        id: 'attribute-1',
        label: 'Kebutuhan Lama',
        isActive: false
      }
    });
  });
});
