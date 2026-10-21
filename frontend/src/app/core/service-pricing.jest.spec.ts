import { describe, expect, it } from '@jest/globals';
import { referenceSchedulePrice, serviceDurationLabel } from './service-pricing';

const start = '2026-10-20T02:00:00.000Z';
const end = '2026-10-20T05:00:00.000Z';
describe('service pricing presentation', () => {
  it('does not hide sub-minute time that crosses a billable unit boundary', () => {
    expect(serviceDurationLabel(start, Date.parse(start) + 3600001)).toBe('1 jam 1 milidetik');
    expect(serviceDurationLabel(start, Date.parse(start) + 1)).toBe('1 milidetik');
  });
  it('separates three hours of service from the catalog reference total', () => {
    expect(serviceDurationLabel(start, end)).toBe('3 jam');
    expect(referenceSchedulePrice(800000, 'hour', start, end)).toMatchObject({
      units: 3,
      amount: 2400000,
    });
  });
  it('retains exact elapsed duration while rounding reference billable units up', () => {
    const half = '2026-10-20T05:30:00.000Z';
    expect(serviceDurationLabel(start, half)).toBe('3 jam 30 menit');
    expect(referenceSchedulePrice(800000, 'hour', start, half)?.units).toBe(4);
    expect(referenceSchedulePrice(800000, 'day', start, half)?.units).toBe(1);
    expect(referenceSchedulePrice(800000, 'booking', start, half)?.amount).toBe(800000);
  });
  it('rejects unavailable rates, units, intervals and monetary overflow', () => {
    for (const rate of [null, undefined, 0, -1, Infinity, NaN])
      expect(referenceSchedulePrice(rate, 'hour', start, end)).toBeNull();
    expect(referenceSchedulePrice(1, 'unknown', start, end)).toBeNull();
    expect(referenceSchedulePrice(1, 'booking', start, 'invalid')).toBeNull();
    expect(referenceSchedulePrice(1, 'hour', 'invalid', end)).toBeNull();
    expect(referenceSchedulePrice(1, 'hour', end, start)).toBeNull();
    expect(referenceSchedulePrice(1, 'hour', start, start)).toBeNull();
    expect(referenceSchedulePrice(999999999999, 'hour', start, end)).toBeNull();
    expect(serviceDurationLabel(null, end)).toBe('Durasi belum tersedia');
  });
});
