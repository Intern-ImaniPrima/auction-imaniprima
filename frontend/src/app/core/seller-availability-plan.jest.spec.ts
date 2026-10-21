import { describe, expect, it } from '@jest/globals';
import { Availability } from './models';
import { planSellerAvailability } from './seller-availability-plan';

const EXISTING: Availability = {
  id: 'availability-existing',
  assetId: 'asset-1',
  status: 'AVAILABLE',
  startAt: '2099-08-10T02:00:00.000Z',
  endAt: '2099-08-10T06:00:00.000Z',
  priceAmount: 100000,
  currency: 'IDR',
};

describe('planSellerAvailability', () => {
  it('treats wall-clock seller input as WIB and rejects precision unsupported by the database', () => {
    const input = {
      startAt: '2099-10-20T09:00',
      endAt: '2099-10-20T17:00',
      priceAmount: 800000.5,
      durationUnit: 'hour',
      status: 'AVAILABLE' as const,
    };
    expect(planSellerAvailability(input).plan).toMatchObject({
      startAt: '2099-10-20T02:00:00.000Z',
      endAt: '2099-10-20T10:00:00.000Z',
      unitPriceAmount: 800000.5,
    });
    expect(planSellerAvailability({ ...input, priceAmount: 0.001 }).error).toBe('INVALID_PRICE');
  });
  it('allows new maintenance inside available supply, but never across reservations', () => {
    const input = {
      startAt: EXISTING.startAt,
      endAt: EXISTING.endAt,
      priceAmount: 0,
      status: 'BLOCKED' as const,
      existingAvailabilities: [EXISTING],
    };
    expect(planSellerAvailability(input).error).toBeNull();
    expect(
      planSellerAvailability({
        ...input,
        existingAvailabilities: [{ ...EXISTING, status: 'RESERVED' }],
      }).error,
    ).toBe('OVERLAPPING_SCHEDULE');
    expect(planSellerAvailability({ ...input, editingAvailabilityId: 'another-block' }).error).toBe(
      'OVERLAPPING_SCHEDULE',
    );
  });
  it('preserves the unit rate without calculating a bill for the availability window', () => {
    const result = planSellerAvailability({
      startAt: '2099-08-11T02:00:00.000Z',
      endAt: '2099-08-11T04:30:00.000Z',
      priceAmount: 125000,
      durationUnit: 'hour',
      status: 'AVAILABLE',
    });

    expect(result.error).toBeNull();
    expect(result.plan).toEqual(
      expect.objectContaining({
        durationUnit: 'hour',
        unitPriceAmount: 125000,
      }),
    );
  });

  it('keeps the same daily rate when the seller opens October through December', () => {
    const result = planSellerAvailability({
      startAt: '2099-10-14T04:00:00.000Z',
      endAt: '2099-12-31T12:00:00.000Z',
      priceAmount: 2000000,
      durationUnit: 'day',
      status: 'AVAILABLE',
    });
    expect(result.error).toBeNull();
    expect(result.plan).toEqual({
      startAt: '2099-10-14T04:00:00.000Z',
      endAt: '2099-12-31T12:00:00.000Z',
      durationUnit: 'day',
      unitPriceAmount: 2000000,
    });
  });

  it('finds overlap with active schedules', () => {
    const result = planSellerAvailability({
      startAt: '2099-08-10T05:00:00.000Z',
      endAt: '2099-08-10T07:00:00.000Z',
      priceAmount: 100000,
      durationUnit: 'hour',
      status: 'AVAILABLE',
      existingAvailabilities: [EXISTING],
    });

    expect(result.error).toBe('OVERLAPPING_SCHEDULE');
    expect(result.conflictingAvailability?.id).toBe(EXISTING.id);
  });

  it('allows adjacent schedules and excludes the schedule being edited', () => {
    const adjacent = planSellerAvailability({
      startAt: EXISTING.endAt,
      endAt: '2099-08-10T08:00:00.000Z',
      priceAmount: 100000,
      durationUnit: 'hour',
      status: 'AVAILABLE',
      existingAvailabilities: [EXISTING],
    });
    const editing = planSellerAvailability({
      startAt: EXISTING.startAt,
      endAt: EXISTING.endAt,
      priceAmount: 100000,
      durationUnit: 'hour',
      status: 'AVAILABLE',
      existingAvailabilities: [EXISTING],
      editingAvailabilityId: EXISTING.id,
    });

    expect(adjacent.error).toBeNull();
    expect(editing.error).toBeNull();
  });

  it('requires a positive price only for buyer-visible schedules', () => {
    const available = planSellerAvailability({
      startAt: '2099-08-11T02:00:00.000Z',
      endAt: '2099-08-11T04:00:00.000Z',
      priceAmount: 0,
      durationUnit: 'hour',
      status: 'AVAILABLE',
    });
    const blocked = planSellerAvailability({
      startAt: '2099-08-11T02:00:00.000Z',
      endAt: '2099-08-11T04:00:00.000Z',
      priceAmount: 0,
      durationUnit: 'hour',
      status: 'BLOCKED',
    });

    expect(available.error).toBe('INVALID_PRICE');
    expect(blocked.error).toBeNull();
  });

  it('rejects past start times for newly created schedules', () => {
    const result = planSellerAvailability({
      startAt: '2026-08-10T02:00:00.000Z',
      endAt: '2026-08-10T04:00:00.000Z',
      priceAmount: 100000,
      durationUnit: 'hour',
      status: 'AVAILABLE',
      requireFutureStart: true,
      now: new Date('2026-08-11T00:00:00.000Z'),
    });

    expect(result.error).toBe('START_NOT_FUTURE');
  });
});
