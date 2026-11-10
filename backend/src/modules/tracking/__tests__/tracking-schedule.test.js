const {
  busyElsewhere,
  assignmentsOf,
  occupiedInterval,
  assertTrackingReschedule
} = require('../tracking-schedule');
const at = (hour) => new Date(Date.UTC(2099, 0, 1, hour));
const target = { targetType: 'RENTAL_ORDER', targetId: 'destination' };
const destination = { bookingStartAt: at(10), bookingEndAt: at(12) };
const order = (start, end, extra = {}) => ({
  id: 'other',
  status: 'CONFIRMED',
  bookingStartAt: at(start),
  bookingEndAt: at(end),
  ...extra
});
const unit = (orders) => ({ assignments: orders.map((rentalOrder) => ({ rentalOrder })) });

describe('interval-aware unit assignments', () => {
  it.each([
    [8, 10, false],
    [12, 14, false],
    [9, 11, true],
    [11, 13, true],
    [10, 12, true],
    [9, 13, true]
  ])('uses half-open intervals for %i-%i: conflict %s', (start, end, expected) => {
    expect(busyElsewhere(unit([order(start, end)]), target, destination)).toBe(expected);
  });
  it('includes frozen preparation/return buffers on both sides', () => {
    const occupied = order(8, 10, { availability: { bufferAfterMinutes: 30 } });
    expect(busyElsewhere(unit([occupied]), target, destination)).toBe(true);
    expect(
      busyElsewhere(unit([order(8, 10)]), target, {
        ...destination,
        availability: { bufferBeforeMinutes: 30 }
      })
    ).toBe(true);
    expect(occupiedInterval(occupied).end).toBe(+at(10) + 1800000);
  });
  it('ignores its own target and cancelled/completed orders but not the other order type', () => {
    expect(busyElsewhere(unit([order(10, 12, { id: 'destination' })]), target, destination)).toBe(false);
    for (const status of ['COMPLETED', 'CANCELLED'])
      expect(busyElsewhere(unit([order(10, 12, { status })]), target, destination)).toBe(false);
    expect(
      busyElsewhere({ assignments: [{ order: order(10, 12, { id: 'destination' }) }] }, target, destination)
    ).toBe(true);
  });
  it('uses legacy pointers only until an authoritative schedule exists', () => {
    const legacy = { rentalOrder: order(10, 12) };
    expect(assignmentsOf(legacy)).toHaveLength(1);
    expect(busyElsewhere({ ...legacy, ...unit([order(14, 16)]) }, target, destination)).toBe(false);
  });
  it('rechecks scheduled units under sorted row locks when accepting a date change', async () => {
    const tx = {
      $queryRaw: jest.fn(),
      trackingUnit: {
        findMany: jest
          .fn()
          .mockResolvedValueOnce([{ id: 'b' }, { id: 'a' }])
          .mockResolvedValue([{ id: 'a', ...unit([order(10, 12)]) }])
      }
    };
    await expect(assertTrackingReschedule(tx, target, destination)).rejects.toMatchObject({
      statusCode: 409
    });
    expect(tx.$queryRaw.mock.calls.map((call) => call.slice(1))).toEqual([['a'], ['b']]);
  });
});
