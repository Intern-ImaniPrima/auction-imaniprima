const { peakReservedQuantity, capacitySegments, assertInventoryCapacity } = require('../inventory-capacity');
const { quantityOf, assertRequestedQuantity } = require('../../../utils/rental-quantity');
const { calculateRentalPricing } = require('../../rentals/rental-pricing.service');
const { createAssetSchema } = require('../../assets/asset.validation');
const { createBidSchema } = require('../../bids/bid.validation');
const { createRentalSchema } = require('../../rentals/rental.validation');
const { createServiceRequestSchema } = require('../../service-requests/service-request.validation');

const at = (hour) => new Date(Date.UTC(2099, 0, 1, hour));
const slot = (start, end, quantity) => ({ startAt: at(start), endAt: at(end), quantity });

describe('Generic rental quantity and continuous capacity', () => {
  it.each([0, -1, 1.5, 10001, '3', true, NaN, Infinity])('rejects invalid quantity %j', (quantity) => {
    expect(() => quantityOf(quantity)).toThrow();
  });
  it('keeps old omitted quantities at one, independently of guest/player capacity', () => {
    expect(quantityOf()).toBe(1);
    expect(assertRequestedQuantity({ capacityValue: 50 }, 1)).toBe(1);
  });
  it.each([6, 7])('accepts a complete quantity %i in the requested bounds', (quantity) => {
    expect(assertRequestedQuantity({ quantity: 6, maxQuantity: 7 }, quantity)).toBe(quantity);
  });
  it.each([1, 5, 8])('rejects a partial or excessive quantity %i', (quantity) => {
    expect(() => assertRequestedQuantity({ quantity: 6, maxQuantity: 7 }, quantity)).toThrow();
  });
  it('does not add non-simultaneous bookings and treats adjacent endpoints as non-overlapping', () => {
    expect(peakReservedQuantity([slot(9, 10, 4), slot(10, 11, 5)], at(9), at(11))).toBe(5);
  });
  it('counts the worst overlap in the middle and clips reservations to the selected range', () => {
    expect(peakReservedQuantity([slot(7, 12, 2), slot(10, 11, 3), slot(12, 13, 8)], at(9), at(12))).toBe(5);
  });
  it('matches an independent discrete oracle across varied overlapping schedules', () => {
    for (let seed = 1; seed < 100; seed += 1) {
      const slots = Array.from({ length: 8 }, (_, index) => {
        const start = (seed * (index + 3)) % 18;
        return slot(start, start + 1 + ((seed + index) % 5), 1 + ((seed + index) % 4));
      });
      const expected = Math.max(
        ...Array.from({ length: 24 }, (_, hour) =>
          slots
            .filter((item) => +item.startAt <= +at(hour) && +item.endAt > +at(hour))
            .reduce((sum, item) => sum + item.quantity, 0)
        )
      );
      expect(peakReservedQuantity(slots, at(0), at(24))).toBe(expected);
    }
  });
  it('returns public remaining capacity segments without buyer identity or notes', () => {
    expect(
      capacitySegments(slot(9, 12), [{ ...slot(10, 11, 6), buyer: 'private', notes: 'private' }], 7)
    ).toEqual([
      { startAt: at(9), endAt: at(10), availableQuantity: 7, reservedQuantity: 0 },
      { startAt: at(10), endAt: at(11), availableQuantity: 1, reservedQuantity: 6 },
      { startAt: at(11), endAt: at(12), availableQuantity: 7, reservedQuantity: 0 }
    ]);
  });
  it('blocks booking even one unit during a fully blocked interval', async () => {
    const client = {
      inventoryMaintenance: { findMany: jest.fn().mockResolvedValue([]) },
      assetAvailability: {
        findMany: jest.fn().mockResolvedValue([{ ...slot(10, 11, 1), status: 'BLOCKED' }])
      }
    };
    await expect(
      assertInventoryCapacity(client, { id: 'asset', totalQuantity: 7 }, at(9), at(12), 1)
    ).rejects.toMatchObject({ statusCode: 409 });
  });
  it.each([
    ['hour', 8, 6, 9600000],
    ['hour', 8, 7, 11200000],
    ['day', 72, 4, 2400000],
    ['day', 25, 3, 1200000],
    ['week', 168, 2, 400000],
    ['night', 24, 2, 400000]
  ])('%s prices units and duration independently', (unit, hours, quantity, total) => {
    const startAt = at(0);
    const endAt = new Date(+startAt + hours * 3600000);
    const pricing = calculateRentalPricing(
      {
        ...slot(0, 24 * 365),
        priceAmount: 200000,
        asset: { totalQuantity: 10, category: { durationUnit: unit } }
      },
      { startAt, endAt, quantity }
    );
    expect(Number(pricing.totalPriceAmount)).toBe(total);
    expect(pricing.quantity).toBe(quantity);
  });
  it('rejects a monetary overflow introduced by quantity', () => {
    expect(() =>
      calculateRentalPricing(
        {
          ...slot(0, 24),
          priceAmount: 999999999999.99,
          asset: { totalQuantity: 2, category: { durationUnit: 'hour' } }
        },
        { ...slot(0, 1), quantity: 2 }
      )
    ).toThrow();
  });
  it('accepts the additive API fields and rejects fractional stock on all write paths', () => {
    const id = '11111111-1111-4111-8111-111111111111';
    const asset = { name: 'Equivalent pool', assetType: 'OTHER', baseLocation: 'Jakarta' };
    const bid = { auctionId: id, assetId: id, amount: 8000000 };
    const rental = { availabilityId: id };
    const request = { requestType: 'OTHER', title: 'Six equivalent units', ...slot(9, 17) };
    expect(createAssetSchema.parse({ ...asset, totalQuantity: 7 }).totalQuantity).toBe(7);
    expect(createBidSchema.parse({ ...bid, quantity: 6 }).quantity).toBe(6);
    expect(createRentalSchema.parse({ ...rental, quantity: 6 }).quantity).toBe(6);
    expect(createServiceRequestSchema.parse({ ...request, quantity: 6, maxQuantity: 7 }).maxQuantity).toBe(7);
    for (const [schema, payload, field] of [
      [createAssetSchema, asset, 'totalQuantity'],
      [createBidSchema, bid, 'quantity'],
      [createRentalSchema, rental, 'quantity'],
      [createServiceRequestSchema, request, 'quantity']
    ])
      expect(schema.safeParse({ ...payload, [field]: 1.5 }).success).toBe(false);
    expect(createServiceRequestSchema.safeParse({ ...request, quantity: 7, maxQuantity: 6 }).success).toBe(
      false
    );
  });
});
