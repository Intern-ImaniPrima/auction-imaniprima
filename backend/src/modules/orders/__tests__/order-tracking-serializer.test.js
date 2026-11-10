const { serializeOrder, orderInclude } = require('../order.serializer');
const { serializeRentalOrder } = require('../../rentals/rental.serializer');

describe.each([
  ['reverse', serializeOrder],
  ['direct', serializeRentalOrder]
])('%s order tracking eligibility projection', (_name, serialize) => {
  test.each([
    ['MOVING', true, true],
    ['MOVING', false, false],
    ['FIXED', true, false],
    ['FIXED', false, false],
    [undefined, true, false],
    ['MOVING', undefined, false]
  ])('mode=%s category=%s -> trackingEnabled=%s', (locationMode, permitted, expected) => {
    const result = serialize({
      asset: {
        id: 'asset',
        locationMode,
        category: { trackingEnabled: permitted },
        locationLatitude: -6.2,
        locationLongitude: 106.8
      }
    });
    expect(result.asset.trackingEnabled).toBe(expected);
    expect(result.asset.locationMode).toBe(locationMode || 'FIXED');
    expect(result.asset).not.toHaveProperty('locationLatitude');
    expect(result.asset).not.toHaveProperty('locationLongitude');
  });

  test('handles a missing asset without inventing a tracking capability', () => {
    expect(serialize({ asset: null }).asset).toBeNull();
  });
});

test('reverse hydration loads only the category permission needed by the projection', () => {
  expect(orderInclude.asset).toEqual({ include: { category: { select: { trackingEnabled: true } } } });
});
