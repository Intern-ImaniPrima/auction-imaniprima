import { OrderStatus, RentalOrderStatus } from './models';

const ORDER_STATUS_LABELS: Record<OrderStatus | RentalOrderStatus, string> = {
  PENDING_PAYMENT: 'Menunggu pembayaran',
  CONFIRMED: 'Dikonfirmasi',
  COMPLETED: 'Selesai',
  CANCELLED: 'Dibatalkan',
};

export function orderStatusLabel(status: OrderStatus | RentalOrderStatus): string {
  return ORDER_STATUS_LABELS[status];
}

export function shortReference(reference?: string | null): string {
  if (!reference) {
    return '-';
  }

  return reference.length > 12 ? reference.slice(-8).toUpperCase() : reference.toUpperCase();
}

export function apiErrorMessage(
  error: unknown,
  fallback: string,
  includeTopLevelMessage = false,
): string {
  if (typeof error !== 'object' || error === null) {
    return fallback;
  }

  const requestError = error as {
    error?: {
      message?: string;
      errors?: Array<{ message?: string }>;
    };
    message?: string;
  };

  return (
    requestError.error?.message ||
    requestError.error?.errors?.find((item) => item.message)?.message ||
    (includeTopLevelMessage ? requestError.message : undefined) ||
    fallback
  );
}
