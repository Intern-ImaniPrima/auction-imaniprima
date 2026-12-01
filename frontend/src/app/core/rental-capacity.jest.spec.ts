import { describe, expect, it } from '@jest/globals';
import { Availability } from './models';
import { availableQuantity, poolSize, quantityRangeLabel } from './rental-capacity';
import { calculateRentalBookingEstimate } from './rental-booking';
import { referenceSchedulePrice } from './service-pricing';

const at = (hour: number) => `2099-10-20T${String(hour).padStart(2, '0')}:00:00+07:00`;
const pool: Availability = {
  id: 'window',
  assetId: 'courts',
  status: 'AVAILABLE',
  startAt: at(8),
  endAt: at(20),
  priceAmount: 200000,
  currency: 'IDR',
  totalQuantity: 7,
  capacitySegments: [
    { startAt: at(8), endAt: at(10), reservedQuantity: 0, availableQuantity: 7 },
    { startAt: at(10), endAt: at(12), reservedQuantity: 5, availableQuantity: 2 },
    { startAt: at(12), endAt: at(20), reservedQuantity: 1, availableQuantity: 6 },
  ],
};

describe('rental capacity', () => {
  it('uses the lowest free count across the whole interval, not just its start', () => {
    expect(availableQuantity(pool, at(8), at(10))).toBe(7);
    expect(availableQuantity(pool, at(9), at(13))).toBe(2);
    expect(availableQuantity(pool, at(12), at(20))).toBe(6);
  });

  it('lets back-to-back intervals share an endpoint', () => {
    expect(availableQuantity(pool, at(8), at(10))).toBe(7);
    expect(availableQuantity(pool, at(12), at(14))).toBe(6);
  });

  it('treats a single-resource window as one free unit and other rows as none', () => {
    const single = { ...pool, totalQuantity: undefined, capacitySegments: undefined };
    expect(availableQuantity(single, at(9), at(10))).toBe(1);
    expect(availableQuantity({ ...single, status: 'RESERVED' }, at(9), at(10))).toBe(0);
    expect(poolSize(single)).toBe(1);
    expect(poolSize(pool)).toBe(7);
  });

  it('labels exact and ranged quantities', () => {
    expect(quantityRangeLabel(6, 7)).toBe('6-7 unit');
    expect(quantityRangeLabel(6, null)).toBe('6 unit');
    expect(quantityRangeLabel(undefined, undefined)).toBe('1 unit');
  });
  it('does not invent free capacity outside a source window or across incomplete segments', () => {
    expect(availableQuantity(pool, at(7), at(9))).toBe(0);
    expect(availableQuantity(pool, at(19), at(21))).toBe(0);
    expect(
      availableQuantity(
        { ...pool, capacitySegments: [pool.capacitySegments![0], pool.capacitySegments![2]] },
        at(9),
        at(13),
      ),
    ).toBe(0);
    expect(availableQuantity(pool, 'bad', at(12))).toBe(0);
  });
  it('blocks preparation and cleanup even when the requested usage itself has free capacity', () => {
    const slot = {
      ...pool,
      totalQuantity: 1,
      bufferBeforeMinutes: 60,
      bufferAfterMinutes: 60,
      inventorySegments: [
        { startAt: at(7), endAt: at(10), reservedQuantity: 1, availableQuantity: 0 },
        { startAt: at(10), endAt: at(21), reservedQuantity: 0, availableQuantity: 1 },
      ],
    };
    expect(availableQuantity(slot, at(10), at(11))).toBe(0);
    expect(availableQuantity(slot, at(11), at(12))).toBe(1);
  });

  it('multiplies the direct booking estimate by quantity', () => {
    const { estimate } = calculateRentalBookingEstimate(pool, at(8), at(16), 'hour', false, 6);
    expect(estimate?.billableUnits).toBe(8);
    expect(estimate?.quantity).toBe(6);
    expect(estimate?.totalPriceAmount).toBe(9600000);
  });

  it('multiplies the reverse reference price by quantity, matching the backend example', () => {
    expect(referenceSchedulePrice(200000, 'hour', at(8), at(16), 7)?.amount).toBe(11200000);
    expect(referenceSchedulePrice(200000, 'hour', at(8), at(16))?.amount).toBe(1600000);
  });
});
