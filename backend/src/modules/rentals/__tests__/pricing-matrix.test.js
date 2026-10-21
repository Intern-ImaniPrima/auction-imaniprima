const cases = require('../../../../../quality-fixtures/rental-pricing-cases.json');
const { calculateRentalPricing } = require('../rental-pricing.service');
const { positiveMoneySchema } = require('../../../utils/money');

describe('Independent rental monetary acceptance matrix', () => {
  it.each(cases)('$id $unit: exact units and final amount', (scenario) => {
    const startAt = new Date(scenario.startAt || '2099-10-20T02:00:00Z');
    const endAt = scenario.endAt
      ? new Date(scenario.endAt)
      : new Date(+startAt + (scenario.milliseconds ?? scenario.minutes * 60000));
    const value = calculateRentalPricing(
      {
        startAt: new Date('2090-01-01'),
        endAt: new Date('2101-01-01'),
        priceAmount: scenario.rate,
        asset: { category: { durationUnit: scenario.unit } }
      },
      { startAt, endAt }
    );
    expect(value.billableUnits).toBe(scenario.expectedUnits);
    expect(Number(value.totalPriceAmount)).toBe(scenario.expectedTotal);
    expect(positiveMoneySchema.safeParse(scenario.rate).success).toBe(true);
  });

  it.each([0, -1, NaN, Infinity, 0.001, 100.001, 1000000000000])(
    'rejects non-payable rate %s',
    (priceAmount) => {
      expect(() =>
        calculateRentalPricing(
          {
            startAt: new Date('2099-01-01'),
            endAt: new Date('2100-01-01'),
            priceAmount,
            asset: { category: { durationUnit: 'hour' } }
          },
          { startAt: new Date('2099-10-20T02:00Z'), endAt: new Date('2099-10-20T05:00Z') }
        )
      ).toThrow();
    }
  );

  it('rejects a total overflow before reserving or persisting an order', () => {
    expect(() =>
      calculateRentalPricing(
        {
          startAt: new Date('2099-01-01'),
          endAt: new Date('2100-01-01'),
          priceAmount: 999999999999.99,
          asset: { category: { durationUnit: 'day' } }
        },
        { startAt: new Date('2099-10-20'), endAt: new Date('2099-10-22') }
      )
    ).toThrow('Total sewa melebihi');
  });

  it.each([
    ['invalid', '2099-10-21'],
    ['2099-10-20', 'invalid'],
    ['2099-10-20', '2099-10-20'],
    ['2099-10-21', '2099-10-20']
  ])('rejects invalid interval %s / %s', (start, end) => {
    expect(() =>
      calculateRentalPricing(
        {
          startAt: new Date('2099-01-01'),
          endAt: new Date('2100-01-01'),
          priceAmount: 800000,
          asset: { category: { durationUnit: 'hour' } }
        },
        { startAt: new Date(start), endAt: new Date(end) }
      )
    ).toThrow();
  });
});
