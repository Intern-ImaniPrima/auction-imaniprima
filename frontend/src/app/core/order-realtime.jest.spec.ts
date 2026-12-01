import { describe, expect, it } from '@jest/globals';
import { Notification } from './models';
import { realtimeOrderUpdate } from './order-realtime';

function notification(overrides: Partial<Notification>): Notification {
  return {
    id: 'notification-1',
    userId: 'user-1',
    type: 'PAYMENT_SUCCEEDED',
    title: 'Pembayaran berhasil',
    message: 'Pembayaran dikonfirmasi.',
    referenceType: 'RENTAL_ORDER',
    referenceId: 'rental-1',
    readAt: null,
    createdAt: '2026-07-27T02:00:00.000Z',
    ...overrides,
  };
}

describe('realtimeOrderUpdate', () => {
  it.each(['RENTAL_CHANGE_PROPOSED', 'RENTAL_CHANGE_ANSWERED'] as const)(
    'refreshes the affected rental on %s, not an unrelated target',
    (type) => {
      expect(realtimeOrderUpdate(notification({ type }))).toMatchObject({
        targetType: 'RENTAL_ORDER',
        targetId: 'rental-1',
      });
      expect(
        realtimeOrderUpdate(notification({ type, referenceType: 'AUCTION_ORDER' })),
      ).toBeNull();
    },
  );
  it('maps rental payment notifications to the affected rental', () => {
    expect(realtimeOrderUpdate(notification({}))).toEqual({
      notificationId: 'notification-1',
      targetType: 'RENTAL_ORDER',
      targetId: 'rental-1',
      message: 'Pembayaran dikonfirmasi. Status pesanan diperbarui secara otomatis.',
    });
  });

  it('refreshes rental readiness when the seller acknowledgement arrives', () => {
    expect(realtimeOrderUpdate(notification({ type: 'RENTAL_ACKNOWLEDGED' }))).toEqual({
      notificationId: 'notification-1',
      targetType: 'RENTAL_ORDER',
      targetId: 'rental-1',
      message: 'Seller telah mengonfirmasi kesiapan pesanan Anda.',
    });
  });

  it('refreshes reverse readiness on the awarded order, not the auction itself', () => {
    expect(
      realtimeOrderUpdate(
        notification({
          type: 'ORDER_ACKNOWLEDGED',
          referenceType: 'AUCTION_ORDER',
          referenceId: 'order-1',
        }),
      ),
    ).toEqual({
      notificationId: 'notification-1',
      targetType: 'AUCTION_ORDER',
      targetId: 'order-1',
      message: 'Seller terpilih telah mengonfirmasi kesiapan pesanan Anda.',
    });
  });

  it('maps auction completion notifications despite their business reference type', () => {
    expect(
      realtimeOrderUpdate(
        notification({
          type: 'ORDER_COMPLETED',
          referenceType: 'REVERSE_AUCTION',
          referenceId: 'order-1',
        }),
      ),
    ).toEqual(
      expect.objectContaining({
        targetType: 'AUCTION_ORDER',
        targetId: 'order-1',
      }),
    );
  });

  it('refreshes the affected order when fulfillment evidence is published', () => {
    expect(
      realtimeOrderUpdate(
        notification({
          type: 'FULFILLMENT_EVIDENCE_ADDED',
          referenceType: 'AUCTION_ORDER',
          referenceId: 'order-1',
        }),
      ),
    ).toEqual({
      notificationId: 'notification-1',
      targetType: 'AUCTION_ORDER',
      targetId: 'order-1',
      message: 'Bukti pelaksanaan baru tersedia. Detail pesanan diperbarui secara otomatis.',
    });
  });

  it('ignores notifications that do not represent an order status change', () => {
    expect(
      realtimeOrderUpdate(
        notification({
          type: 'WALLET_TOP_UP',
          referenceType: 'TOP_UP',
          referenceId: 'wallet-transaction-1',
        }),
      ),
    ).toBeNull();
  });
});
