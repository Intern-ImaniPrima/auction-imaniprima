import { describe, expect, it } from '@jest/globals';
import { Asset, Availability, ServiceRequest } from '../../core/models';
import {
  SellerAssetMatch,
  evaluateSellerAssetMatch,
  pickShowcaseSlides,
  pickSideImage,
  sortMatchesByFit,
} from './seller-request-match';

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
  it('accepts a produk when category, requested attributes, and schedule match', () => {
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

  it('matches no produk when an older request has no category', () => {
    const result = evaluateSellerAssetMatch(
      asset({ categoryId: null }),
      request({ categoryId: null }),
      [availability()],
    );

    expect(result.categoryMatches).toBe(false);
    expect(result.eligible).toBe(false);
    expect(result.issues).toContain('Kebutuhan buyer belum memiliki kategori.');
  });

  it('matches strict text exactly without changing flexible comparisons', () => {
    const required = request().requestedAttributeValues![0];
    const need = request({
      requestedAttributeValues: [
        {
          ...required,
          value: 'Box',
          categoryAttribute: {
            ...required.categoryAttribute!,
            attributeType: { ...required.categoryAttribute!.attributeType!, valueType: 'TEXT' },
          },
        },
      ],
    });
    const offered = asset({
      attributeValues: [{ ...asset().attributeValues![0], value: 'Box pendingin' }],
    });
    expect(evaluateSellerAssetMatch(offered, need, []).specificationsMatch).toBe(true);
    expect(
      evaluateSellerAssetMatch(offered, { ...need, requireMatchingSpecs: true }, [])
        .specificationsMatch,
    ).toBe(false);
  });

  it('does not treat category mismatch or an unapproved produk as eligible', () => {
    expect(evaluateSellerAssetMatch(asset({ categoryId: 'other' }), request(), []).eligible).toBe(
      false,
    );
    expect(
      evaluateSellerAssetMatch(asset({ status: 'PENDING_APPROVAL' }), request(), []).eligible,
    ).toBe(false);
  });
  it('rejects a produk whose unit stock is below the requested minimum', () => {
    const short = evaluateSellerAssetMatch(
      asset({ totalQuantity: 5 }),
      request({ quantity: 6 }),
      [],
    );
    expect(short.quantityMatches).toBe(false);
    expect(short.eligible).toBe(false);
    expect(short.issues).toContain('Stok produk 5 unit, buyer membutuhkan minimal 6 unit.');

    const enough = evaluateSellerAssetMatch(
      asset({ totalQuantity: 7 }),
      request({ quantity: 6, maxQuantity: 7 }),
      [],
    );
    expect(enough.quantityMatches).toBe(true);
    expect(enough.eligible).toBe(true);
  });

  it('lets a Seller with part of the stock join a multi-Seller request', () => {
    const partial = evaluateSellerAssetMatch(
      asset({ totalQuantity: 2 }),
      request({ quantity: 6, fulfillmentMode: 'MULTI_SELLER' }),
      [],
    );
    expect(partial.quantityMatches).toBe(true);
    expect(partial.eligible).toBe(true);
  });
});

describe('sortMatchesByFit', () => {
  it('puts active listings with the fewest differing specifications first', () => {
    const match = (id: string, eligible: boolean, unmatchedLabels: string[]) =>
      ({ asset: { id }, eligible, unmatchedLabels }) as unknown as SellerAssetMatch;
    const sorted = sortMatchesByFit([
      match('crane', true, ['Equipment Type', 'Brand']),
      match('draft-excavator', false, []),
      match('excavator', true, ['Brand']),
      match('exact', true, []),
    ]);

    expect(sorted.map((item) => item.asset.id)).toEqual([
      'exact',
      'excavator',
      'crane',
      'draft-excavator',
    ]);
  });
});

describe('pickShowcaseSlides', () => {
  it('keeps only pictured slides, in their original order, up to the limit', () => {
    const slides = [
      { id: 'a', image: null },
      { id: 'b', image: '/b.jpg' },
      { id: 'c', image: '/c.jpg' },
      { id: 'd', image: '/d.jpg' },
    ];
    expect(pickShowcaseSlides(slides, 2).map((slide) => slide.id)).toEqual(['b', 'c']);
  });

  it('returns no slides when nothing is pictured', () => {
    expect(pickShowcaseSlides([{ image: null }, { image: null }])).toEqual([]);
  });
});

describe('pickSideImage', () => {
  it('uses a produk photo that no slide shows', () => {
    expect(pickSideImage(['/a.jpg', '/b.jpg'], [{ image: '/a.jpg' }])).toBe('/b.jpg');
  });

  it('shows no side image rather than repeating a slide photo', () => {
    expect(pickSideImage(['/a.jpg'], [{ image: '/a.jpg' }])).toBeNull();
  });
});
