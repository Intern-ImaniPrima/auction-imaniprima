import { HttpErrorResponse } from '@angular/common/http';
import { OrderStatus, Payment, StorageCleanupNamespace } from '../../core/models';

// Labels and formatting for the Admin operations page; no component state.

export function statusClass(status: string): string {
  if (
    [
      'ACTIVE',
      'OPEN',
      'SCHEDULED',
      'CONFIRMED',
      'COMPLETED',
      'SUCCEEDED',
      'APPROVED',
      'WINNING',
      'HEALTHY',
    ].includes(status)
  ) {
    return 'ok';
  }

  if (['CANCELLED', 'FAILED', 'REJECTED', 'WITHDRAWN', 'CRITICAL'].includes(status)) {
    return 'stop';
  }

  return 'wait';
}

export function orderStatusLabel(status: OrderStatus): string {
  const labels: Record<OrderStatus, string> = {
    PENDING_PAYMENT: 'Menunggu pembayaran',
    CONFIRMED: 'Dikonfirmasi',
    CANCELLED: 'Dibatalkan',
    COMPLETED: 'Selesai',
  };

  return labels[status];
}

export function marketStatusHint(status: OrderStatus): string {
  const hints: Record<OrderStatus, string> = {
    PENDING_PAYMENT: 'Pantau pembayaran Buyer.',
    CONFIRMED: 'Tinjau bukti sebelum diselesaikan.',
    CANCELLED: 'Tidak ada tindakan lanjutan.',
    COMPLETED: 'Pemenuhan telah ditutup.',
  };

  return hints[status];
}

export function paymentStatusHint(status: Payment['status']): string {
  const hints: Record<Payment['status'], string> = {
    PENDING: 'Menunggu penyelesaian Buyer.',
    SUCCEEDED: 'Sudah masuk register.',
    FAILED: 'Perlu diperiksa pada riwayat aktivitas.',
  };
  return hints[status];
}

export function storageNamespaceLabel(namespace: StorageCleanupNamespace | string): string {
  const labels: Record<string, string> = {
    LISTINGS: 'Media produk',
    VERIFICATIONS: 'Dokumen verifikasi',
    FULFILLMENT_EVIDENCE: 'Bukti pelaksanaan',
    'FULFILLMENT-EVIDENCE': 'Bukti pelaksanaan',
  };
  return labels[namespace.toUpperCase()] || namespace;
}

export function storageStatusLabel(status: string): string {
  const labels: Record<string, string> = {
    HEALTHY: 'Sehat',
    WARNING: 'Perlu perhatian',
    CRITICAL: 'Kritis',
    NEVER_RUN: 'Belum pernah',
    UNKNOWN: 'Tidak diketahui',
    RUNNING: 'Berjalan',
    SUCCEEDED: 'Berhasil',
    PARTIAL: 'Sebagian berhasil',
    FAILED: 'Gagal',
  };

  return labels[status] ?? status;
}

export function storageAlertMessage(code: string): string {
  const messages: Record<string, string> = {
    STORAGE_PROVIDER_UNAVAILABLE: 'Layanan penyimpanan tidak dapat dihubungi.',
    STORAGE_INVENTORY_UNAVAILABLE: 'Daftar file belum bisa dibaca.',
    STORAGE_MISSING_REFERENCES:
      'Ada file yang tercatat di aplikasi tetapi tidak ditemukan di penyimpanan.',
    STORAGE_INVALID_REFERENCES: 'Ada alamat file yang tidak sesuai.',
    STORAGE_ELIGIBLE_ORPHANS: 'Ada file yang tidak lagi digunakan dan bisa dibersihkan.',
    STORAGE_CLEANUP_FAILED: 'Pembersihan file terakhir gagal.',
    STORAGE_CLEANUP_PARTIAL: 'Sebagian file belum berhasil dibersihkan.',
    STORAGE_CLEANUP_LEASE_EXPIRED:
      'Pembersihan melewati batas waktu proses. Periksa hasilnya sebelum mencoba lagi.',
  };

  return messages[code] ?? 'Ada masalah penyimpanan yang perlu diperiksa.';
}

export function formatBytes(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined || !Number.isFinite(bytes)) return '-';
  if (bytes < 1024) return `${bytes} B`;

  const units = ['KB', 'MB', 'GB', 'TB'];
  let value = bytes / 1024;
  let unitIndex = 0;

  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024;
    unitIndex += 1;
  }

  return `${value.toLocaleString('id-ID', { maximumFractionDigits: 1 })} ${units[unitIndex]}`;
}

export function createIdempotencyKey(): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }

  return `admin-action-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

export function paymentSettlementErrorMessage(error: unknown, fallback: string): string {
  if (!(error instanceof HttpErrorResponse)) return fallback;
  if (error.status === 0)
    return 'Layanan tidak dapat dijangkau. Tindakan dapat dicoba ulang dengan referensi yang sama.';
  if (error.status === 403)
    return 'Sesi ini tidak memiliki izin Admin untuk konfirmasi pembayaran manual.';
  if (error.status === 409)
    return 'Status transaksi atau mode pembayaran sudah berubah. Muat ulang antrean sebelum mencoba lagi.';
  if (error.status === 400) return 'Catatan atau target pembayaran tidak valid.';
  return fallback;
}
