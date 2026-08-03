const { buildOrderSpecificationSnapshot } = require('../order-specification.service');

describe('Order specification snapshot service', () => {
  it('captures a detached and sorted copy of listing, request, and availability specifications', () => {
    const listingValue = { amount: 250 };
    const validation = { min: 1, max: 500 };
    const capturedAt = new Date('2026-07-28T08:00:00.000Z');

    const snapshot = buildOrderSpecificationSnapshot({
      capturedAt,
      listing: {
        id: 'listing-1',
        categoryId: 'category-1',
        name: 'Ruang Rapat Utama',
        description: 'Ruang rapat dengan proyektor',
        assetType: 'OTHER',
        status: 'ACTIVE',
        baseLocation: 'Jakarta',
        serviceArea: null,
        capacityValue: '20.00',
        capacityUnit: 'person',
        metadata: { floor: 3 },
        category: {
          id: 'category-1',
          name: 'Venue',
          slug: 'venue',
          durationUnit: 'hour',
          status: 'ACTIVE'
        },
        attributeValues: [
          {
            categoryAttributeId: 'attribute-2',
            value: 'Indoor',
            categoryAttribute: {
              label: 'Tipe venue',
              isRequired: true,
              isFilterable: true,
              isActive: false,
              sortOrder: 20,
              options: ['Indoor', 'Outdoor'],
              validation: null,
              attributeType: {
                id: 'type-2',
                code: 'SINGLE_SELECT',
                name: 'Pilihan tunggal',
                valueType: 'STRING'
              }
            }
          },
          {
            categoryAttributeId: 'attribute-1',
            value: listingValue,
            categoryAttribute: {
              label: 'Kapasitas',
              isRequired: true,
              isFilterable: true,
              isActive: true,
              sortOrder: 10,
              options: null,
              validation,
              attributeType: {
                id: 'type-1',
                code: 'NUMERIC_SPEC',
                name: 'Angka',
                valueType: 'NUMBER'
              }
            }
          }
        ]
      },
      serviceRequest: {
        id: 'request-1',
        categoryId: 'category-1',
        requestType: 'OTHER',
        title: 'Butuh venue rapat',
        description: null,
        originLocation: 'Jakarta',
        destinationLocation: null,
        startAt: new Date('2026-08-01T01:00:00.000Z'),
        endAt: new Date('2026-08-01T05:00:00.000Z'),
        maxBudget: '1500000.00',
        currency: 'IDR',
        status: 'ON_AUCTION',
        metadata: null,
        category: null,
        requestedAttributeValues: []
      },
      availability: {
        id: 'availability-1',
        assetId: 'listing-1',
        startAt: new Date('2026-08-01T01:00:00.000Z'),
        endAt: new Date('2026-08-01T05:00:00.000Z'),
        priceAmount: '1000000.00',
        currency: 'IDR',
        notes: 'Termasuk kebersihan'
      }
    });

    listingValue.amount = 999;
    validation.max = 999;

    expect(snapshot).toEqual(
      expect.objectContaining({
        version: 1,
        capturedAt: '2026-07-28T08:00:00.000Z',
        listing: expect.objectContaining({
          id: 'listing-1',
          capacityValue: 20,
          attributes: [
            expect.objectContaining({
              categoryAttributeId: 'attribute-1',
              label: 'Kapasitas',
              value: { amount: 250 },
              validation: { min: 1, max: 500 }
            }),
            expect.objectContaining({
              categoryAttributeId: 'attribute-2',
              label: 'Tipe venue',
              isActive: false,
              value: 'Indoor'
            })
          ]
        }),
        request: expect.objectContaining({
          id: 'request-1',
          maxBudget: 1500000,
          startAt: '2026-08-01T01:00:00.000Z'
        }),
        availability: expect.objectContaining({
          id: 'availability-1',
          priceAmount: 1000000,
          notes: 'Termasuk kebersihan'
        })
      })
    );
  });

  it('keeps absent transaction sources explicit', () => {
    const snapshot = buildOrderSpecificationSnapshot({
      capturedAt: new Date('2026-07-28T08:00:00.000Z')
    });

    expect(snapshot).toEqual({
      version: 1,
      capturedAt: '2026-07-28T08:00:00.000Z',
      listing: null,
      request: null,
      availability: null
    });
  });
});
