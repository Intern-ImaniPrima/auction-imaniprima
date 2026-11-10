import { describe, expect, it } from '@jest/globals';
import { AvailabilityAsset, OrderSpecificationSnapshot } from './models';
import { showOrderTracking } from './order-tracking-visibility';

const asset: AvailabilityAsset = {
  id: 'asset',
  ownerId: 'seller',
  name: 'Unit',
  assetType: 'VEHICLE',
  status: 'ACTIVE',
  baseLocation: 'Jakarta',
  locationMode: 'MOVING',
};
const snapshot: OrderSpecificationSnapshot = {
  version: 1,
  capturedAt: '2026-11-02T00:00:00Z',
  listing: { ...asset, attributes: [], locationMode: 'MOVING' },
};

describe('showOrderTracking', () => {
  it('uses current backend eligibility rather than historical tracking configuration', () => {
    expect(
      showOrderTracking({
        asset: { ...asset, trackingEnabled: false },
        specificationSnapshot: snapshot,
      }),
    ).toBe(false);
    expect(showOrderTracking({ asset: { ...asset, trackingEnabled: true } })).toBe(true);
  });

  it('hides fixed assets for Direct and Reverse even on legacy API responses', () => {
    expect(showOrderTracking({ asset: { ...asset, locationMode: 'FIXED' } })).toBe(false);
    expect(
      showOrderTracking({
        specificationSnapshot: {
          ...snapshot,
          listing: { ...snapshot.listing!, locationMode: 'FIXED' },
        },
      }),
    ).toBe(false);
  });

  it('hides tracking disabled by the current category', () => {
    expect(
      showOrderTracking({
        asset: {
          ...asset,
          category: {
            id: 'category',
            name: 'Category',
            slug: 'category',
            status: 'ACTIVE',
            trackingEnabled: false,
          },
        },
      }),
    ).toBe(false);
  });

  it('does not treat missing legacy mode as FIXED; authorization remains server-side', () => {
    expect(showOrderTracking({})).toBe(true);
    expect(showOrderTracking({ specificationSnapshot: snapshot })).toBe(true);
    expect(showOrderTracking(null)).toBe(false);
  });
});
