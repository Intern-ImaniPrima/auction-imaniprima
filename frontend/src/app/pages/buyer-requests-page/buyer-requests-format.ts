import { attributeOptionLabel } from '../../core/category-attributes';
import {
  Auction,
  Bid,
  OrderStatus,
  RequestedAttributeValue,
  ServiceRequest,
  ServiceRequestStatus,
} from '../../core/models';
import { isNoPreference } from '../../core/request-preference';

// Labels and display helpers for the Buyer requests page; no component state.

export function bidStatusLabel(status: Bid['status']): string {
  const labels: Record<Bid['status'], string> = {
    ACTIVE: 'Aktif',
    WITHDRAWN: 'Ditarik',
    WINNING: 'Terpilih',
    REJECTED: 'Tidak dipilih',
  };
  return labels[status];
}

export function orderStatusLabel(status: OrderStatus): string {
  const labels: Record<OrderStatus, string> = {
    PENDING_PAYMENT: 'Menunggu pembayaran',
    CONFIRMED: 'Pesanan dikonfirmasi',
    COMPLETED: 'Pesanan selesai',
    CANCELLED: 'Pesanan dibatalkan',
  };
  return labels[status];
}

export function offeredValue(value: unknown, options?: unknown): string {
  if (isNoPreference(value)) return 'Tidak ada preferensi';
  if (value === null || value === undefined) return 'Belum dicantumkan';
  if (typeof value === 'boolean') return value ? 'Ya' : 'Tidak';
  return attributeOptionLabel(String(value), options);
}

export function requestStatusLabel(status: ServiceRequestStatus): string {
  const labels: Record<ServiceRequestStatus, string> = {
    DRAFT: 'Draf',
    OPEN: 'Terbuka',
    ON_AUCTION: 'Dalam lelang',
    CLOSED: 'Penawaran ditutup',
    CANCELLED: 'Dibatalkan',
  };
  return labels[status];
}

export function auctionStatusLabel(auction: Auction): string {
  const labels: Record<Auction['status'], string> = {
    DRAFT: 'Draf',
    SCHEDULED: 'Terjadwal',
    OPEN: 'Menerima penawaran',
    CLOSED: 'Ditutup',
    CANCELLED: 'Dibatalkan',
  };

  if (auction.status === 'OPEN' && new Date(auction.endAt).getTime() <= Date.now()) {
    return 'Menunggu pemenang';
  }

  return labels[auction.status];
}

export function attributeDisplay(attribute: RequestedAttributeValue): string {
  const value = attribute.value;
  if (isNoPreference(value)) return 'Tidak ada preferensi';
  if (typeof value === 'boolean') return value ? 'Ya' : 'Tidak';
  if (value && typeof value === 'object') return JSON.stringify(value);
  if (typeof value === 'string') {
    return attributeOptionLabel(value, attribute.categoryAttribute?.options);
  }
  return String(value ?? '-');
}

export function workflowStage(request: ServiceRequest, auction: Auction | null): number {
  if (request.status === 'CLOSED' || auction?.order) return 4;
  if (request.status === 'ON_AUCTION' || ['OPEN', 'SCHEDULED'].includes(auction?.status || ''))
    return 3;
  if (request.status === 'OPEN' || auction?.status === 'DRAFT') return 2;
  return 1;
}
