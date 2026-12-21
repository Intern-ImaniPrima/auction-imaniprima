import { Notification } from './models';

export type RealtimeOrderTarget = 'AUCTION_ORDER' | 'RENTAL_ORDER';

export interface RealtimeOrderUpdate {
  notificationId: string;
  targetType: RealtimeOrderTarget;
  targetId: string;
  message: string;
}

const UPDATE_MESSAGES: Partial<Record<Notification['type'], string>> = {
  PAYMENT_SUCCEEDED: 'Pembayaran dikonfirmasi. Status pesanan diperbarui secara otomatis.',
  ORDER_CANCELLED: 'Pesanan lelang dibatalkan. Status terbaru sudah ditampilkan.',
  ORDER_COMPLETED: 'Pesanan lelang selesai. Riwayat pesanan diperbarui secara otomatis.',
  FULFILLMENT_EVIDENCE_ADDED:
    'Bukti pelaksanaan baru tersedia. Detail pesanan diperbarui secara otomatis.',
  RENTAL_CANCELLED: 'Pesanan sewa dibatalkan. Status terbaru sudah ditampilkan.',
  RENTAL_COMPLETED: 'Layanan sewa selesai. Riwayat pesanan diperbarui secara otomatis.',
  RENTAL_ACKNOWLEDGED: 'Seller telah mengonfirmasi kesiapan pesanan Anda.',
  ORDER_ACKNOWLEDGED: 'Seller terpilih telah mengonfirmasi kesiapan pesanan Anda.',
  RENTAL_CHANGE_PROPOSED: 'Pengajuan jadwal baru tersedia. Pesanan belum berubah.',
  RENTAL_CHANGE_ANSWERED: 'Pengajuan perubahan jadwal telah dijawab. Detail pesanan diperbarui.',
};

export function realtimeOrderUpdate(notification: Notification | null): RealtimeOrderUpdate | null {
  if (!notification?.referenceId) return null;

  let targetType: RealtimeOrderTarget | null = null;

  if (
    notification.type === 'RENTAL_CANCELLED' ||
    notification.type === 'RENTAL_COMPLETED' ||
    notification.type === 'RENTAL_ACKNOWLEDGED' ||
    ((notification.type === 'RENTAL_CHANGE_PROPOSED' ||
      notification.type === 'RENTAL_CHANGE_ANSWERED') &&
      notification.referenceType === 'RENTAL_ORDER') ||
    (notification.type === 'FULFILLMENT_EVIDENCE_ADDED' &&
      notification.referenceType === 'RENTAL_ORDER') ||
    (notification.type === 'PAYMENT_SUCCEEDED' && notification.referenceType === 'RENTAL_ORDER')
  ) {
    targetType = 'RENTAL_ORDER';
  }

  if (
    notification.type === 'ORDER_CANCELLED' ||
    notification.type === 'ORDER_COMPLETED' ||
    notification.type === 'ORDER_ACKNOWLEDGED' ||
    ((notification.type === 'RENTAL_CHANGE_PROPOSED' ||
      notification.type === 'RENTAL_CHANGE_ANSWERED') &&
      notification.referenceType === 'REVERSE_AUCTION') ||
    (notification.type === 'FULFILLMENT_EVIDENCE_ADDED' &&
      notification.referenceType === 'AUCTION_ORDER') ||
    (notification.type === 'PAYMENT_SUCCEEDED' && notification.referenceType === 'AUCTION_ORDER')
  ) {
    targetType = 'AUCTION_ORDER';
  }

  if (!targetType) return null;

  return {
    notificationId: notification.id,
    targetType,
    targetId: notification.referenceId,
    message: UPDATE_MESSAGES[notification.type] || 'Status pesanan diperbarui secara otomatis.',
  };
}
