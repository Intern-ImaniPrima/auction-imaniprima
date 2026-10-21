const {
  normalizePeriods,
  requestPeriodData,
  offerPeriods,
  periodRuns,
  serializePeriods
} = require('../quantity-periods');
const { peakReservedQuantity, capacitySegments } = require('../../modules/availabilities/inventory-capacity');
const { occupancyEvents } = require('../../modules/availabilities/booking-buffer');
const { createServiceRequestSchema } = require('../../modules/service-requests/service-request.validation');

const at = (hours) => new Date(+new Date('2099-10-20T02:00Z') + hours * 3600000);
const p = (start, end, quantity) => ({
  startAt: at(start).toISOString(),
  endAt: at(end).toISOString(),
  quantity
});
const periods = [p(0, 24, 2), p(24, 48, 4), p(48, 72, 2)];
const request = { startAt: at(0), endAt: at(72), quantity: 4, quantityPeriods: periods };

describe('time-varying reverse quantities', () => {
  it('normalizes offset instants, coalesces neighbors, derives a peak and leaves input untouched', () => {
    const input = [p(0, 12, 2), p(12, 24, 2), ...periods.slice(1)];
    input[0].startAt = '2099-10-20T09:00:00+07:00';
    expect(requestPeriodData({ ...request, quantity: undefined, quantityPeriods: input })).toEqual({
      quantity: 4,
      quantityPeriods: periods
    });
    expect(input).toHaveLength(4);
    expect(input[0].startAt).toContain('+07:00');
  });
  it.each([-1, 0, 1.5, '2', null, true, 10001])('rejects invalid period quantity %j', (quantity) => {
    expect(() => normalizePeriods([p(0, 72, quantity)], at(0), at(72))).toThrow();
  });
  it.each(
    [
      [],
      [p(1, 72, 2)],
      [p(0, 24, 2), p(25, 72, 4)],
      [p(0, 25, 2), p(24, 72, 4)],
      [p(0, 24, 2)],
      [p(24, 72, 4), p(0, 24, 2)],
      [p(0, 0, 2)],
      [{ ...p(0, 72, 2), secretOverride: true }],
      [{ ...p(0, 72, 2), startAt: '2099-10-20T02:00' }]
    ].map((value) => ({ value }))
  )('rejects gaps, overlaps, incomplete bounds, unzoned dates and extra fields: %j', ({ value }) => {
    expect(() => normalizePeriods(value, at(0), at(72))).toThrow();
  });
  it('bounds input to sixty periods before coalescing and rejects inconsistent summary/max values', () => {
    expect(() =>
      normalizePeriods(
        Array.from({ length: 61 }, (_, i) => p(i, i + 1, 2)),
        at(0),
        at(61)
      )
    ).toThrow();
    expect(() => requestPeriodData({ ...request, quantity: 3 })).toThrow('ringkasan');
    expect(() => requestPeriodData({ ...request, maxQuantity: 4 })).toThrow('maksimum');
  });
  it('validates patch values against the complete current request and allows explicit clearing', () => {
    expect(requestPeriodData({ title: 'Renamed' }, request)).toEqual({
      quantity: 4,
      quantityPeriods: periods
    });
    expect(() => requestPeriodData({ endAt: at(73) }, request)).toThrow();
    expect(requestPeriodData({ quantityPeriods: null }, request)).toEqual({ quantityPeriods: null });
    expect(requestPeriodData({ title: 'Flat' })).toEqual({});
  });
  it('exposes the period field through the real request schema without coercing quantities', () => {
    const body = {
      requestType: 'OTHER',
      title: 'Phased event',
      startAt: at(0).toISOString(),
      endAt: at(72).toISOString(),
      quantityPeriods: periods
    };
    expect(createServiceRequestSchema.parse(body).quantityPeriods).toEqual(periods);
    expect(createServiceRequestSchema.safeParse({ ...body, quantityPeriods: [p(0, 72, '2')] }).success).toBe(
      false
    );
  });
  it('shifts the whole timeline without redistributing quantities or changing duration', () => {
    expect(offerPeriods(request, { startAt: at(1), endAt: at(73) })).toEqual([
      p(1, 25, 2),
      p(25, 49, 4),
      p(49, 73, 2)
    ]);
    expect(() => offerPeriods(request, { startAt: at(0), endAt: at(71) })).toThrow('durasi');
    expect(() => offerPeriods(request, { startAt: at(0), endAt: at(72) }, 2)).toThrow('seluruh');
    expect(offerPeriods({}, null)).toBeNull();
  });
  it('keeps the base units continuously on hire and pads only extra-unit arrivals and returns', () => {
    expect(periodRuns(periods, 15, 30)).toEqual([
      { startAt: new Date(+at(0) - 900000), endAt: new Date(+at(72) + 1800000), quantity: 2 },
      { startAt: new Date(+at(24) - 900000), endAt: new Date(+at(48) + 1800000), quantity: 2 }
    ]);
    expect(
      capacitySegments({ startAt: at(0), endAt: at(72) }, periodRuns(periods), 7).map(
        (s) => s.availableQuantity
      )
    ).toEqual([5, 3, 5]);
  });
  it('counts overlapping turnaround of extra units instead of pretending peak usage is enough', () => {
    const events = periodRuns([p(0, 1, 3), p(1, 1.5, 1), p(1.5, 2.5, 3)], 0, 45);
    expect(peakReservedQuantity(events, at(0), at(4))).toBe(5);
  });
  it('expands saved occupancy using saved buffers and preserves flat compatibility', () => {
    const events = occupancyEvents([
      { ...request, bufferBeforeMinutes: 15, bufferAfterMinutes: 30, assetId: 'same-pool' }
    ]);
    expect(events).toHaveLength(2);
    expect(events.every((event) => event.assetId === 'same-pool')).toBe(true);
    expect(serializePeriods({})).toEqual({});
    expect(serializePeriods(request)).toEqual({ quantityPeriods: periods });
  });
});
