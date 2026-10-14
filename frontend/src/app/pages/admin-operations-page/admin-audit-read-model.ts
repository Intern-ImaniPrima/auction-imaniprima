import { AuditLog, AuditLogListOptions } from '../../core/models';

export const ADMIN_AUDIT_ENTITY_TYPES = [
  'ASSET',
  'AUCTION',
  'AUTH',
  'AVAILABILITY',
  'BID',
  'NOTIFICATION',
  'ORDER',
  'PAYMENT',
  'RENTAL_ORDER',
  'SERVICE_REQUEST',
  'USER',
  'VERIFICATION_REQUEST',
  'WALLET',
  'SYSTEM',
] as const;

const ACTIVITY_LABELS: Record<string, string> = {
  ASSET_SUBMIT: 'Listing diajukan untuk ditinjau',
  AUCTION_AUTO_CLOSE: 'Lelang ditutup otomatis',
  AUCTION_AUTO_CLOSE_FAILED: 'Penutupan lelang otomatis gagal',
  AUCTION_CLOSE: 'Lelang ditutup',
  AUTH_LOGIN: 'Pengguna masuk ke akun',
  CATEGORY_ARCHIVED: 'Kategori diarsipkan',
  CATEGORY_ATTRIBUTE_CREATED: 'Atribut kategori ditambahkan',
  CATEGORY_ATTRIBUTE_REMOVED: 'Atribut kategori dihapus',
  CATEGORY_ATTRIBUTE_UPDATED: 'Atribut kategori diperbarui',
  CATEGORY_CREATED: 'Kategori dibuat',
  CATEGORY_UPDATED: 'Kategori diperbarui',
  MARKETPLACE_CONFIG_UPDATED: 'Konfigurasi marketplace diperbarui',
  ORDER_CANCEL: 'Pesanan dibatalkan',
  ORDER_COMPLETE: 'Pesanan ditandai selesai',
  PAYMENT_CREATE: 'Pembayaran dibuat',
  PAYMENT_MARKED_AS_PAID: 'Pembayaran ditandai lunas',
  RENTAL_PAYMENT_EXPIRED: 'Batas pembayaran sewa berakhir',
  USER_ROLES: 'Hak akses pengguna diperbarui',
  WALLET_PAYMENT_SUCCEEDED: 'Pembayaran wallet berhasil',
  WALLET_TOP_UP: 'Saldo wallet ditambahkan',
};

const ENTITY_LABELS: Record<string, string> = {
  ASSET: 'Listing',
  AUCTION: 'Lelang',
  AUTH: 'Sesi akun',
  AVAILABILITY: 'Ketersediaan',
  BID: 'Penawaran seller',
  NOTIFICATION: 'Notifikasi',
  ORDER: 'Pesanan lelang',
  PAYMENT: 'Pembayaran',
  RENTAL_ORDER: 'Pesanan sewa',
  SERVICE_REQUEST: 'Permintaan layanan',
  SYSTEM: 'Sistem',
  USER: 'Pengguna',
  VERIFICATION_REQUEST: 'Permintaan verifikasi',
  WALLET: 'Wallet',
};

export function auditCodeLabel(value: string): string {
  return value
    .toLowerCase()
    .split('_')
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

export function auditActorLabel(auditLog: AuditLog): string {
  return auditLog.actor?.name || auditLog.actor?.email || auditLog.actorId || 'Sistem';
}

export function auditRoleLabel(role?: string | null): string {
  if (!role) return 'Sistem';
  if (role === 'VENDOR') return 'Seller';
  if (role === 'BUYER') return 'Buyer';
  if (role === 'ADMIN') return 'Administrator';
  return auditCodeLabel(role);
}

export function auditActivityTitle(action: string): string {
  const baseAction = action.endsWith('_REPLAYED') ? action.slice(0, -9) : action;
  const label = ACTIVITY_LABELS[baseAction] || auditCodeLabel(baseAction);
  return action.endsWith('_REPLAYED') ? `${label} (diproses ulang)` : label;
}

export function auditEntityLabel(entityType: string): string {
  return ENTITY_LABELS[entityType] || auditCodeLabel(entityType);
}

export function auditActivitySummary(auditLog: AuditLog): string {
  if (auditLog.statusCode >= 500) return 'Proses gagal dan memerlukan pemeriksaan.';
  if (auditLog.statusCode >= 400) return 'Permintaan ditolak oleh aturan sistem.';
  if (auditLog.statusCode >= 300) return 'Permintaan dialihkan dan tetap tercatat.';
  return 'Tindakan diproses dan tercatat oleh backend.';
}

export function auditResultLabel(statusCode: number): string {
  if (statusCode >= 200 && statusCode < 300) return 'Berhasil';
  if (statusCode >= 300 && statusCode < 400) return 'Dialihkan';
  if (statusCode >= 400 && statusCode < 500) return 'Ditolak';
  if (statusCode >= 500) return 'Gagal';
  return 'Dicatat';
}

export function auditStatusClass(statusCode: number): string {
  if (statusCode >= 200 && statusCode < 300) return 'ok';
  if (statusCode >= 400) return 'stop';
  return 'wait';
}

export function auditMetadataValue(auditLog: AuditLog, key: string): string {
  const value = auditLog.metadata?.[key];
  if (value === null || value === undefined || value === '') return '-';
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

export function formatAuditMetadata(metadata: Record<string, unknown> | null | undefined): string {
  return JSON.stringify(metadata ?? {}, null, 2) ?? '{}';
}

export interface AdminAuditFilters {
  action: string;
  entityType: string;
  actorId: string;
  entityId: string;
  from: string;
  to: string;
  page: number;
  limit: number;
}

function dateBoundary(value: string, endOfDay: boolean): string {
  const date = new Date(`${value}T00:00:00`);
  if (endOfDay) date.setHours(23, 59, 59, 999);
  return date.toISOString();
}

export function auditLogOptions(filters: AdminAuditFilters): AuditLogListOptions {
  const action = filters.action.trim();
  return {
    action: action ? action.toUpperCase() : undefined,
    entityType: filters.entityType.trim() || undefined,
    actorId: filters.actorId.trim() || undefined,
    entityId: filters.entityId.trim() || undefined,
    from: filters.from ? dateBoundary(filters.from, false) : undefined,
    to: filters.to ? dateBoundary(filters.to, true) : undefined,
    page: filters.page,
    limit: filters.limit,
  };
}
