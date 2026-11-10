const { Prisma } = require('@prisma/client');
const { locationData, serializeListingLocation, assertLocationChange } = require('../listing-location');
const { createAssetSchema, updateAssetSchema } = require('../asset.validation');
const { serializeAsset } = require('../asset.serializer');
const { buildOrderSpecificationSnapshot } = require('../../orders/order-specification.service');

const point = { latitude: -6.175392, longitude: 106.827153 };
const asset = {
  id: '11111111-1111-4111-8111-111111111111',
  ownerId: 'seller',
  locationMode: 'MOVING',
  locationLatitude: new Prisma.Decimal(point.latitude),
  locationLongitude: new Prisma.Decimal(point.longitude),
  attributeValues: []
};
const payload = { name: 'Generic resource', baseLocation: 'Jakarta', assetType: 'OTHER' };

describe('generic listing location and Seller-confirmed map pin', () => {
  it('accepts both modes without branching on category names', () => {
    for (const locationMode of ['FIXED', 'MOVING']) {
      expect(createAssetSchema.parse({ ...payload, locationMode, mapPoint: point })).toMatchObject({
        locationMode,
        mapPoint: point
      });
    }
  });

  it.each([
    { latitude: 91, longitude: 106 },
    { latitude: -91, longitude: 106 },
    { latitude: 1, longitude: 181 },
    { latitude: 1, longitude: -181 },
    { latitude: '1', longitude: 106 },
    { latitude: 1, longitude: null },
    { latitude: NaN, longitude: 106 },
    { latitude: 1, longitude: Infinity },
    { latitude: 1 },
    { longitude: 106 },
    {},
    [],
    'Jakarta',
    { latitude: 1, longitude: 106, source: 'VERIFIED_GPS' }
  ])('rejects an invalid or untrusted point: %j', (mapPoint) => {
    expect(createAssetSchema.safeParse({ ...payload, mapPoint }).success).toBe(false);
    expect(() => locationData({ mapPoint })).toThrow();
  });

  it('rejects an unknown mode at the HTTP validation and service boundaries', () => {
    expect(updateAssetSchema.safeParse({ locationMode: 'GPS' }).success).toBe(false);
    expect(() => locationData({ locationMode: 'GPS' })).toThrow();
  });

  it('preserves omitted values and clears both coordinates only for explicit null', () => {
    expect(locationData({ name: 'Renamed' })).toEqual({});
    expect(locationData({ mapPoint: null })).toEqual({ locationLatitude: null, locationLongitude: null });
    expect(locationData({ mapPoint: point })).toEqual({
      locationLatitude: point.latitude,
      locationLongitude: point.longitude
    });
    expect(updateAssetSchema.parse({ mapPoint: null })).toEqual({ mapPoint: null });
  });

  it('retains zero and coordinate limits instead of treating them as absent', () => {
    expect(serializeListingLocation({ locationLatitude: 0, locationLongitude: 0 }, true).mapPoint).toEqual({
      latitude: 0,
      longitude: 0
    });
    expect(locationData({ mapPoint: { latitude: -90, longitude: 180 } })).toEqual({
      locationLatitude: -90,
      locationLongitude: 180
    });
  });

  it('does not invent a point for legacy listings', () => {
    expect(serializeListingLocation({ metadata: { address: { city: 'Jakarta' } } })).toEqual({
      locationMode: 'FIXED',
      mapPoint: null,
      mapPointPrecision: null
    });
  });

  it('only exposes the exact point to the owner or Admin', () => {
    for (const auth of [
      { userId: 'seller', roles: ['VENDOR'] },
      { userId: 'admin', roles: ['ADMIN'] }
    ]) {
      expect(serializeAsset(asset, auth)).toMatchObject({
        locationMode: 'MOVING',
        mapPoint: point,
        mapPointPrecision: 'EXACT'
      });
    }
    for (const auth of [
      { userId: 'buyer', roles: ['BUYER'] },
      { userId: 'other', roles: ['VENDOR'] }
    ]) {
      expect(serializeAsset(asset, auth)).toMatchObject({
        mapPoint: { latitude: -6.18, longitude: 106.82 },
        mapPointPrecision: 'APPROXIMATE'
      });
    }
  });

  it('freezes the exact point and mode in a new transaction snapshot', () => {
    const snapshot = buildOrderSpecificationSnapshot({ listing: asset });
    expect(snapshot.listing).toMatchObject({
      locationMode: 'MOVING',
      mapPoint: point,
      mapPointPrecision: 'EXACT'
    });
    expect(asset.locationLatitude.toNumber()).toBe(point.latitude);
  });

  it('uses the tracking resource lock and refuses to silently remove active tracking', async () => {
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([]),
      trackingUnit: { count: jest.fn().mockResolvedValue(1) }
    };
    await expect(assertLocationChange(tx, asset.id, { locationMode: 'FIXED' })).rejects.toMatchObject({
      statusCode: 409
    });
    expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
    expect(tx.trackingUnit.count).toHaveBeenCalledWith({ where: { assetId: asset.id, retiredAt: null } });
    tx.trackingUnit.count.mockResolvedValue(0);
    await expect(assertLocationChange(tx, asset.id, { locationMode: 'FIXED' })).resolves.toBeUndefined();
  });
});
