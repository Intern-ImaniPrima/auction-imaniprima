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
      jasmine.objectContaining({
        bookingStartAt: startAt,
        bookingEndAt: endAt,
        unitPriceAmount: 480000,
        durationUnit: 'hour',
        billableUnits: 6,
        priceAmount: 2880000,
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

    expect(reserved).toEqual(jasmine.objectContaining({ status: 'RESERVED', startAt, endAt }));
    expect(remainders).toEqual(
      jasmine.arrayWithExactContents([
        jasmine.objectContaining({ startAt: source!.startAt, endAt: startAt }),
        jasmine.objectContaining({ startAt: endAt, endAt: source!.endAt }),
      ]),
    );
  });
});
