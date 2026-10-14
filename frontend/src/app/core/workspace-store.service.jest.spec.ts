import { describe, expect, it } from '@jest/globals';
import { RentalOrder, User } from './models';
import { WorkspaceStoreService } from './workspace-store.service';

const BUYER: User = {
  id: 'demo-buyer',
  name: 'Buyer Demo',
  email: 'buyer.demo@imaniprima.local',
  verificationStatus: 'VERIFIED',
  status: 'ACTIVE',
  roles: ['BUYER'],
};

describe('WorkspaceStoreService rental booking', () => {
  it('stores pricing snapshots and preserves unbooked availability ranges', () => {
    const store = new WorkspaceStoreService();
    const source = store.availabilities().find((availability) => availability.id === 'av-003');
    expect(source).toBeDefined();

    const startAt = new Date(new Date(source!.startAt).getTime() + 60 * 60 * 1000).toISOString();
    const endAt = new Date(new Date(source!.endAt).getTime() - 60 * 60 * 1000).toISOString();
    const rental = store.createRental(BUYER, {
      availabilityId: source!.id,
      startAt,
      endAt,
      notes: 'Booking sebagian slot demo',
    }) as RentalOrder;

    expect(rental).toEqual(
      expect.objectContaining({
        bookingStartAt: startAt,
        bookingEndAt: endAt,
        unitPriceAmount: 480000,
        durationUnit: 'day',
        billableUnits: 1,
        priceAmount: 480000,
        status: 'PENDING_PAYMENT',
      }),
    );

    const reserved = store.availabilities().find((availability) => availability.id === source!.id);
    const remainders = store
      .availabilities()
      .filter(
        (availability) =>
          availability.assetId === source!.assetId &&
          availability.status === 'AVAILABLE' &&
          availability.id !== source!.id,
      );

    expect(reserved).toEqual(expect.objectContaining({ status: 'RESERVED', startAt, endAt }));
    expect(remainders).toHaveLength(2);
    expect(remainders).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ startAt: source!.startAt, endAt: startAt }),
        expect.objectContaining({ startAt: endAt, endAt: source!.endAt }),
      ]),
    );
  });
});
