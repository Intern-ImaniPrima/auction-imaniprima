const { calculateRentalPricing } = require('../rental-pricing.service');

function createAvailability(overrides = {}) {
  return {
    startAt: new Date('2030-01-01T00:00:00.000Z'),
    endAt: new Date('2030-01-03T00:00:00.000Z'),
    priceAmount: 100000,
    asset: {
      category: {
        durationUnit: 'day'
      }
    },
    ...overrides
  };
}

describe('Rental pricing service', () => {
  it('charges only three buyer-selected days from an October-December availability', () => {
    const result = calculateRentalPricing(
      createAvailability({
        startAt: new Date('2099-10-01T02:00:00.000Z'),
        endAt: new Date('2099-12-31T10:00:00.000Z'),
        priceAmount: 2000000
      }),
      {
        startAt: new Date('2099-11-10T02:00:00.000Z'),
        endAt: new Date('2099-11-13T02:00:00.000Z')
      }
    );
    expect(result.durationUnit).toBe('day');
    expect(result.billableUnits).toBe(3);
    expect(Number(result.unitPriceAmount)).toBe(2000000);
    expect(Number(result.totalPriceAmount)).toBe(6000000);
  });

  it('rounds a partial hour up to the next billable unit', () => {
    const result = calculateRentalPricing(
      createAvailability({
        endAt: new Date('2030-01-01T04:00:00.000Z'),
        asset: {
          category: {
            durationUnit: 'hour'
          }
        }
      }),
      {
        startAt: new Date('2030-01-01T00:30:00.000Z'),
        endAt: new Date('2030-01-01T02:01:00.000Z')
      }
    );

    expect(result.durationUnit).toBe('hour');
    expect(result.billableUnits).toBe(2);
    expect(Number(result.unitPriceAmount)).toBe(100000);
    expect(Number(result.totalPriceAmount)).toBe(200000);
  });

  it('treats night as a 24-hour billing unit', () => {
    const result = calculateRentalPricing(
      createAvailability({
        asset: {
          category: {
            durationUnit: 'night'
          }
        }
      }),
      {
        startAt: new Date('2030-01-01T00:00:00.000Z'),
        endAt: new Date('2030-01-02T01:00:00.000Z')
      }
    );

    expect(result.billableUnits).toBe(2);
    expect(Number(result.totalPriceAmount)).toBe(200000);
  });

  it('keeps a legacy uncategorized full-window booking as one package', () => {
    const result = calculateRentalPricing(
      createAvailability({
        asset: {
          category: null
        }
      }),
      {}
    );

    expect(result.durationUnit).toBe('booking');
    expect(result.billableUnits).toBe(1);
    expect(Number(result.totalPriceAmount)).toBe(100000);
  });

  it('rejects a partial booking when the listing has no pricing unit', () => {
    expect(() =>
      calculateRentalPricing(
        createAvailability({
          asset: {
            category: null
          }
        }),
        {
          startAt: new Date('2030-01-01T06:00:00.000Z'),
          endAt: new Date('2030-01-01T12:00:00.000Z')
        }
      )
    ).toThrow('Asset category must use hour, day, night, or week pricing');
  });

  it('rejects a range outside the published availability', () => {
    expect(() =>
      calculateRentalPricing(createAvailability(), {
        startAt: new Date('2029-12-31T23:00:00.000Z'),
        endAt: new Date('2030-01-01T02:00:00.000Z')
      })
    ).toThrow('Requested schedule is no longer covered by this availability');
  });
});
