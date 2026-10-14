import { describe, expect, it } from '@jest/globals';
import { Asset, Availability, ServiceRequest } from '../../core/models';
import { evaluateSellerAssetMatch } from './seller-request-match';

const categoryId = 'category-1';
const attributeId = 'attribute-1';

function request(overrides: Partial<ServiceRequest> = {}): ServiceRequest {
  return {
    id: 'request-1',
    buyerId: 'buyer-1',
    categoryId,
    requestType: 'COURIER_SERVICE',
    title: 'Pengiriman dokumen',
    startAt: '2026-08-10T01:00:00.000Z',
    endAt: '2026-08-10T09:00:00.000Z',
    currency: 'IDR',
    status: 'ON_AUCTION',
    createdAt: '2026-08-01T01:00:00.000Z',
    requestedAttributeValues: [
      {
        id: 'requested-value-1',
        serviceRequestId: 'request-1',
        categoryAttributeId: attributeId,
        value: 20,
        normalizedNumber: 20,
        categoryAttribute: {
          id: attributeId,
          label: 'Kapasitas harian',
          isRequired: true,
          isFilterable: true,
          sortOrder: 0,
          attributeType: {
            id: 'type-1',
            code: 'NUMBER',
            name: 'Number',
            valueType: 'NUMBER',
          },
        },
      },
    ],
    ...overrides,
  };
}

function asset(overrides: Partial<Asset> = {}): Asset {
  return {
    id: 'asset-1',
    ownerId: 'seller-1',
    categoryId,
    name: 'Kurir prioritas',
    assetType: 'COURIER_SERVICE',
    status: 'ACTIVE',
    baseLocation: 'Jakarta',
    createdAt: '2026-08-01T01:00:00.000Z',
    attributeValues: [
      {
        id: 'listing-value-1',
        assetId: 'asset-1',
        categoryAttributeId: attributeId,
        value: 25,
        normalizedNumber: 25,
      },
    ],
    ...overrides,
  };
}

function availability(overrides: Partial<Availability> = {}): Availability {
  return {
    id: 'availability-1',
    assetId: 'asset-1',
    status: 'AVAILABLE',
    startAt: '2026-08-10T00:00:00.000Z',
    endAt: '2026-08-10T10:00:00.000Z',
    currency: 'IDR',
    ...overrides,
  };
}

describe('evaluateSellerAssetMatch', () => {
  it('accepts a listing when category, requested attributes, and schedule match', () => {
    const result = evaluateSellerAssetMatch(asset(), request(), [availability()]);

    expect(result.eligible).toBe(true);
    expect(result.issues).toEqual([]);
  });

  it('reports incompatible specifications and an uncovered schedule', () => {
    const result = evaluateSellerAssetMatch(
      asset({
        attributeValues: [
          {
            id: 'listing-value-1',
            assetId: 'asset-1',
            categoryAttributeId: attributeId,
            value: 10,
            normalizedNumber: 10,
          },
        ],
      }),
      request(),
      [availability({ status: 'RESERVED' })],
    );

    expect(result.eligible).toBe(true);
    expect(result.specificationsMatch).toBe(false);
    expect(result.scheduleMatches).toBe(false);
    expect(result.issues.join(' ')).toContain('Kapasitas harian');
  });

  it('uses the technical request type when an older request has no category', () => {
    const result = evaluateSellerAssetMatch(
      asset({ categoryId: null }),
      request({ categoryId: null }),
      [availability()],
    );

    expect(result.categoryMatches).toBe(true);
    expect(result.eligible).toBe(true);
  });

  it('does not treat category mismatch or an unapproved listing as eligible', () => {
    expect(evaluateSellerAssetMatch(asset({ categoryId: 'other' }), request(), []).eligible).toBe(
      false,
    );
    expect(
      evaluateSellerAssetMatch(asset({ status: 'PENDING_APPROVAL' }), request(), []).eligible,
    ).toBe(false);
  });
});
