import { describe, expect, it } from '@jest/globals';
import {
  calculateRentalBookingEstimate,
  normalizeRentalDurationUnit,
  rentalDurationUnitLabel,
  toDatetimeLocalValue,
} from './rental-booking';
import { Availability } from './models';

const AVAILABILITY: Availability = {
  id: 'availability-1',
  assetId: 'asset-1',
  status: 'AVAILABLE',
  startAt: '2030-01-01T00:00:00.000Z',
  endAt: '2030-01-03T00:00:00.000Z',
  priceAmount: 100000,
  currency: 'IDR',
};

describe('rental booking pricing', () => {
  it('rounds partial hours up using the same rule as the backend', () => {
    const result = calculateRentalBookingEstimate(
      AVAILABILITY,
      '2030-01-01T00:30:00.000Z',
      '2030-01-01T02:01:00.000Z',
      'HOUR',
    );

    expect(result.error).toBeNull();
    expect(result.estimate).toEqual(
      expect.objectContaining({
        durationUnit: 'hour',
        billableUnits: 2,
        unitPriceAmount: 100000,
        totalPriceAmount: 200000,
      }),
    );
  });

  it('allows an uncategorized legacy listing only for its full window', () => {
    const fullWindow = calculateRentalBookingEstimate(
      AVAILABILITY,
      AVAILABILITY.startAt,
      AVAILABILITY.endAt,
      null,
      true,
    );
    const partialWindow = calculateRentalBookingEstimate(
      AVAILABILITY,
      '2030-01-01T01:00:00.000Z',
      '2030-01-01T02:00:00.000Z',
      null,
      true,
    );

    expect(fullWindow.estimate?.durationUnit).toBe('booking');
    expect(fullWindow.estimate?.totalPriceAmount).toBe(100000);
    expect(partialWindow).toEqual({
      estimate: null,
      error: 'UNSUPPORTED_DURATION_UNIT',
    });
  });

  it('rejects a selection outside the seller availability', () => {
    const result = calculateRentalBookingEstimate(
      AVAILABILITY,
      '2029-12-31T23:00:00.000Z',
      '2030-01-01T01:00:00.000Z',
      'day',
    );

    expect(result.error).toBe('OUTSIDE_AVAILABILITY');
    expect(result.estimate).toBeNull();
  });

  it('normalizes unit labels and preserves a local datetime round trip', () => {
    const source = '2030-01-01T08:30:00.000Z';
    const localValue = toDatetimeLocalValue(source);

    expect(normalizeRentalDurationUnit(' NIGHT ')).toBe('night');
    expect(rentalDurationUnitLabel('week')).toBe('minggu');
    expect(new Date(localValue).getTime()).toBe(new Date(source).getTime());
  });
});
