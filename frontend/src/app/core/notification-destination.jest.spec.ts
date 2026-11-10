import { describe, expect, it } from '@jest/globals';
import { Notification } from './models';
import { notificationDestination } from './notification-destination';

function notification(overrides: Partial<Notification> = {}): Notification {
  return {
    id: 'notification-1',
    userId: 'buyer-1',
    type: 'PAYMENT_SUCCEEDED',
    title: 'Pembayaran berhasil',
    message: 'Pesanan sudah dibayar.',
    referenceType: 'RENTAL_ORDER',
    referenceId: 'rental-1',
    readAt: null,
    createdAt: '2026-07-27T08:00:00.000Z',
    ...overrides,
  };
}

describe('notificationDestination', () => {
  it('opens the referenced rental order detail', () => {
    expect(notificationDestination(notification())).toBe('/orders/rentals/rental-1');
  });

  it('opens the shared checkout of a multi-Seller allocation', () => {
    expect(
      notificationDestination(
        notification({ referenceType: 'ORDER_GROUP', referenceId: 'group-1' }),
      ),
    ).toBe('/orders/groups/group-1');
  });

  it('opens the referenced auction order detail', () => {
    expect(
      notificationDestination(
        notification({
          referenceType: 'AUCTION_ORDER',
          referenceId: 'order-1',
        }),
      ),
    ).toBe('/orders/order-1');
  });

  it('supports auction order subtype references used by lifecycle notifications', () => {
    expect(
      notificationDestination(
        notification({
          type: 'ORDER_COMPLETED',
          referenceType: 'REVERSE_AUCTION',
          referenceId: 'order-2',
        }),
      ),
    ).toBe('/orders/order-2');
  });

  it('falls back to the order workspace when the reference id is unavailable', () => {
    expect(
      notificationDestination(
        notification({
          type: 'RENTAL_CANCELLED',
          referenceType: 'RENTAL_ORDER',
          referenceId: null,
        }),
      ),
    ).toBe('/orders');
  });

  it('routes supporting notifications to their corresponding workspace', () => {
    expect(
      notificationDestination(
        notification({
          type: 'WALLET_TOP_UP',
          referenceType: 'TOP_UP',
          referenceId: null,
        }),
      ),
    ).toBe('/finance');
    expect(
      notificationDestination(
        notification({
          type: 'LISTING_APPROVED',
          referenceType: 'ASSET',
          referenceId: 'asset-1',
        }),
      ),
    ).toBe('/assets/asset-1');
  });

  it('opens the auction room referenced by auction and bid activity', () => {
    expect(
      notificationDestination(
        notification({
          type: 'BID_SUBMITTED',
          referenceType: 'AUCTION',
          referenceId: 'auction-1',
        }),
      ),
    ).toBe('/auctions/auction-1');
  });
});
