import { describe, expect, it } from '@jest/globals';
import { Availability, OperatingHours } from './models';
import {
  nextOperatingSession,
  operatingRangeAllowed,
  operatingSession,
  validOperatingHours,
} from './operating-hours';
import { calculateRentalBookingEstimate } from './rental-booking';

const hours: OperatingHours = {
  timeZone: 'Asia/Jakarta',
  daysOfWeek: [1, 2, 3, 4, 5],
  opensAt: '09:00',
  closesAt: '17:00',
};
const slot: Availability = {
  id: 'slot',
  assetId: 'asset',
  status: 'AVAILABLE',
  startAt: '2026-10-14T00:00:00Z',
  endAt: '2026-12-31T12:00:00Z',
  priceAmount: 150000,
  currency: 'IDR',
  operatingHours: hours,
};

describe('operating hours booking', () => {
  it('finds the next open session after a closed weekend', () => {
    expect(nextOperatingSession(slot, new Date('2026-10-17T01:00:00Z'))).toEqual({
      start: new Date('2026-10-19T02:00:00Z'),
      end: new Date('2026-10-19T10:00:00Z'),
    });
  });
  it('excludes closed weekdays and reserved intervals', () => {
    expect(operatingSession(slot, new Date('2026-10-18T02:00:00Z'))).toBeNull();
    expect(
      operatingSession({ ...slot, status: 'RESERVED' }, new Date('2026-10-14T02:00:00Z')),
    ).toBeNull();
  });
  it('rejects closed time and prices only the valid buyer interval', () => {
    expect(
      calculateRentalBookingEstimate(slot, '2026-10-14T01:00:00Z', '2026-10-14T03:00:00Z', 'hour')
        .error,
    ).toBe('OUTSIDE_OPERATING_HOURS');
    expect(
      calculateRentalBookingEstimate(slot, '2026-10-14T02:15:00Z', '2026-10-14T04:15:00Z', 'hour')
        .estimate?.totalPriceAmount,
    ).toBe(300000);
    expect(
      operatingRangeAllowed(
        slot,
        new Date('2026-10-14T09:00:00Z'),
        new Date('2026-10-15T03:00:00Z'),
      ),
    ).toBe(false);
  });
  it('keeps unrestricted multi-day equipment use unchanged', () => {
    expect(
      calculateRentalBookingEstimate(
        { ...slot, operatingHours: null, priceAmount: 2000000 },
        '2026-10-14T02:00:00Z',
        '2026-10-17T02:00:00Z',
        'day',
      ).estimate?.totalPriceAmount,
    ).toBe(6000000);
  });
  it('validates same-day opening configuration', () => {
    expect(validOperatingHours({ ...hours, daysOfWeek: [] })).toBe(false);
    expect(validOperatingHours({ ...hours, closesAt: '08:00' })).toBe(false);
  });
});
