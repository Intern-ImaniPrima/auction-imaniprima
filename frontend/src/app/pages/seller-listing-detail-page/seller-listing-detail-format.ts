import { attributeOptionLabel } from '../../core/category-attributes';
import {
  AssetStatus,
  Availability,
  CategoryAttribute,
  ListingAttributeValue,
} from '../../core/models';

export interface CalendarDay {
  date: Date;
  key: string;
  inCurrentMonth: boolean;
  today: boolean;
  past: boolean;
}

// Labels and schedule/attribute display helpers for the Seller listing detail page; no component state.

export function slotTimeOnDay(slot: Availability, day: CalendarDay): string {
  const dayStart = new Date(day.date);
  dayStart.setHours(0, 0, 0, 0);
  const start = new Date(slot.startAt);
  // Indonesian time style everywhere in the app: 08.00, not 08:00.
  if (start >= dayStart) {
    return `${String(start.getHours()).padStart(2, '0')}.${String(start.getMinutes()).padStart(2, '0')}`;
  }
  return (slot.operatingHours?.opensAt || '00:00').replace(':', '.');
}

export function durationHours(availability: Availability): number {
  return Math.max(
    1,
    Math.round(
      (new Date(availability.endAt).getTime() - new Date(availability.startAt).getTime()) /
        3_600_000,
    ),
  );
}

export function statusLabel(status: AssetStatus): string {
  const labels: Record<AssetStatus, string> = {
    INVENTORY: 'Aset internal',
    DRAFT: 'Draf',
    PENDING_APPROVAL: 'Menunggu tinjauan',
    ACTIVE: 'Aktif',
    REJECTED: 'Perlu revisi',
    INACTIVE: 'Nonaktif',
    ARCHIVED: 'Diarsipkan',
  };
  return labels[status];
}

export function statusDescription(status: AssetStatus): string {
  const descriptions: Record<AssetStatus, string> = {
    INVENTORY: 'Aset untuk penawaran lelang. Belum ditampilkan dalam katalog sewa.',
    DRAFT: 'Lengkapi informasi dan jadwal sebelum dikirim.',
    PENDING_APPROVAL: 'Perubahan produk ini sedang dalam proses peninjauan.',
    ACTIVE: 'Produk tampil dan dapat ditemukan oleh Buyer.',
    REJECTED: 'Periksa catatan peninjauan, perbaiki, lalu kirim ulang.',
    INACTIVE: 'Produk disembunyikan sementara dari katalog.',
    ARCHIVED: 'Produk ditutup permanen dan hanya dapat dilihat.',
  };
  return descriptions[status];
}

export function availabilityStatusLabel(status: Availability['status']): string {
  return {
    AVAILABLE: 'Tersedia',
    RESERVED: 'Dipesan',
    BLOCKED: 'Diblokir',
    CANCELLED: 'Dibatalkan',
  }[status];
}

export function attributeDisplayValue(attribute: ListingAttributeValue): string {
  const value = attribute.value;
  const labels: Record<string, string> = {
    STANDARD: 'Standar',
    SECURE: 'Aman',
    PRIORITY: 'Prioritas',
    NEW: 'Baru',
    GOOD: 'Baik',
    FAIR: 'Cukup',
  };

  if (typeof value === 'boolean') return value ? 'Ya' : 'Tidak';
  if (Array.isArray(value)) return value.join(', ');
  if (value && typeof value === 'object') return Object.values(value).join(' x ');
  if (typeof value === 'string' && labels[value]) return labels[value];
  return attributeOptionLabel(String(value ?? '-'), attribute.categoryAttribute?.options);
}

export function normalizedAttributeValue(attribute: CategoryAttribute, value: unknown): unknown {
  if (attribute.attributeType?.valueType === 'JSON' && typeof value === 'string') {
    return JSON.parse(value);
  }
  return value;
}
