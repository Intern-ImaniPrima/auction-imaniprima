const { bookingOccupancy, bufferPolicy, occupancyEvent, serializeBuffer } = require('../booking-buffer');
const { calculateRentalPricing } = require('../../rentals/rental-pricing.service');
const { createAssetSchema, updateAssetSchema } = require('../../assets/asset.validation');

const at = (hour, minute = 0) => new Date(Date.UTC(2099, 0, 1, hour, minute));
describe('operational time is separate from priced usage', () => {
  it('uses zero defaults and immutable separate occupied bounds', () => {
    const startAt = at(9);
    expect(bufferPolicy()).toEqual({ bufferBeforeMinutes: 0, bufferAfterMinutes: 0 });
    expect(
      bookingOccupancy({ bufferBeforeMinutes: 15, bufferAfterMinutes: 30 }, startAt, at(10))
    ).toMatchObject({ occupiedStartAt: at(8, 45), occupiedEndAt: at(10, 30) });
    expect(startAt).toEqual(at(9));
  });
  it.each([-1, 1.5, '15', null, true, 10081])('rejects invalid minute input %j', (value) => {
    expect(updateAssetSchema.safeParse({ bufferBeforeMinutes: value }).success).toBe(false);
    expect(updateAssetSchema.safeParse({ bufferAfterMinutes: value }).success).toBe(false);
  });
  it('allows an explicit zero reset and bounded seven-calendar-day buffers', () => {
    expect(updateAssetSchema.parse({ bufferBeforeMinutes: 0, bufferAfterMinutes: 10080 })).toEqual({
      bufferBeforeMinutes: 0,
      bufferAfterMinutes: 10080
    });
    expect(
      createAssetSchema.parse({
        name: 'Generic resource',
        assetType: 'OTHER',
        baseLocation: 'Jakarta',
        bufferAfterMinutes: 30
      }).bufferAfterMinutes
    ).toBe(30);
  });
  it('rejects a future usage interval whose preparation would already be in the past', () => {
    expect(() =>
      bookingOccupancy(
        { bufferBeforeMinutes: 15 },
        new Date(Date.now() + 300000),
        new Date(Date.now() + 3600000)
      )
    ).toThrow('persiapan');
  });
  it('does not apply the future-start rule to historical calendar envelopes', () => {
    expect(
      bookingOccupancy(
        { bufferBeforeMinutes: 15 },
        new Date('2000-01-01T09:00Z'),
        new Date('2000-01-01T10:00Z'),
        false
      ).occupiedStartAt.toISOString()
    ).toBe('2000-01-01T08:45:00.000Z');
  });
  it('uses actual saved occupancy instead of the current listing policy', () => {
    expect(
      occupancyEvent({
        startAt: at(9),
        endAt: at(10),
        occupiedStartAt: at(8, 45),
        occupiedEndAt: at(10, 30),
        quantity: 2
      })
    ).toMatchObject({ startAt: at(8, 45), endAt: at(10, 30), quantity: 2 });
    expect(occupancyEvent({ startAt: at(9), endAt: at(10) })).toEqual({ startAt: at(9), endAt: at(10) });
  });
  it('does not leak source generated columns as if they were a booked operational interval', () => {
    expect(
      serializeBuffer({
        status: 'AVAILABLE',
        bufferAfterMinutes: 30,
        occupiedStartAt: at(9),
        occupiedEndAt: at(10),
        inventorySegments: []
      })
    ).toEqual({ bufferBeforeMinutes: 0, bufferAfterMinutes: 30, inventorySegments: [] });
    expect(serializeBuffer({ bufferBeforeMinutes: 0, bufferAfterMinutes: 0 })).toEqual({});
  });
  it.each([
    ['hour', 1, 1],
    ['day', 24, 1],
    ['night', 24, 1],
    ['week', 168, 1]
  ])('never adds buffer to %s duration pricing', (durationUnit, hours, billableUnits) => {
    const endAt = new Date(+at(9) + hours * 3600000);
    const result = calculateRentalPricing(
      {
        startAt: at(0),
        endAt: new Date('2100-01-01'),
        priceAmount: 200000,
        asset: {
          totalQuantity: 7,
          bufferBeforeMinutes: 120,
          bufferAfterMinutes: 120,
          category: { durationUnit }
        }
      },
      { startAt: at(9), endAt, quantity: 3 }
    );
    expect(result.billableUnits).toBe(billableUnits);
    expect(Number(result.totalPriceAmount)).toBe(600000);
  });
});
