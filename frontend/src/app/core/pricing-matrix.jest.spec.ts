import { describe, expect, it } from '@jest/globals';
import matrix from '../../../../quality-fixtures/rental-pricing-cases.json';
import { calculateRentalBookingEstimate } from './rental-booking';
import { referenceSchedulePrice } from './service-pricing';
import { moneyMinorUnits } from './money';

interface Scenario {
  id: string;
  unit: string;
  rate: number;
  minutes?: number;
  milliseconds?: number;
  startAt?: string;
  endAt?: string;
  expectedUnits: number;
  expectedTotal: number;
}
const cases: Scenario[] = matrix;

describe('Independent frontend monetary acceptance matrix', () => {
  it.each(cases)(
    '$id $unit: estimate and reverse reference agree with the acceptance amount',
    (scenario) => {
      const startAt = new Date(scenario.startAt || '2099-10-20T02:00:00Z');
      const endAt = scenario.endAt
        ? new Date(scenario.endAt)
        : new Date(+startAt + (scenario.milliseconds ?? scenario.minutes! * 60000));
      const value = calculateRentalBookingEstimate(
        {
          id: 'fixture',
          assetId: 'asset',
          status: 'AVAILABLE',
          startAt: '2090-01-01',
          endAt: '2101-01-01',
          priceAmount: scenario.rate,
          currency: 'IDR',
        },
        startAt,
        endAt,
        scenario.unit,
      );
      expect(value.error).toBeNull();
      expect(value.estimate?.billableUnits).toBe(scenario.expectedUnits);
      expect(value.estimate?.totalPriceAmount).toBe(scenario.expectedTotal);
      expect(referenceSchedulePrice(scenario.rate, scenario.unit, +startAt, +endAt)?.amount).toBe(
        scenario.expectedTotal,
      );
    },
  );
  it.each([0.001, 100.001, NaN, Infinity, -1, 1000000000000])(
    'rejects unrepresentable amount %s',
    (value) => {
      expect(moneyMinorUnits(value)).toBeNull();
    },
  );
  it('does not expose an overflowing estimate or reverse reference', () => {
    const result = calculateRentalBookingEstimate(
      {
        id: 'fixture',
        assetId: 'asset',
        status: 'AVAILABLE',
        startAt: '2099-01-01',
        endAt: '2100-01-01',
        priceAmount: 999999999999.99,
        currency: 'IDR',
      },
      '2099-10-20',
      '2099-10-22',
      'day',
    );
    expect(result.error).toBe('PRICE_LIMIT_EXCEEDED');
    expect(result.estimate).toBeNull();
    expect(referenceSchedulePrice(999999999999.99, 'day', '2099-10-20', '2099-10-22')).toBeNull();
  });
});
