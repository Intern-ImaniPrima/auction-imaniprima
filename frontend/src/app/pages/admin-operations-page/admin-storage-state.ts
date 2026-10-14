import { HttpErrorResponse } from '@angular/common/http';
import { DestroyRef, Injectable, computed, effect, inject, signal } from '@angular/core';
import { Subscription } from 'rxjs';

import { AdminApiService } from '../../core/admin-api.service';
import {
  PageResult,
  StorageCleanupHistoryOptions,
  StorageCleanupMode,
  StorageCleanupNamespace,
  StorageCleanupRun,
  StorageCleanupRunStatus,
  StorageCleanupTrigger,
  StorageDiagnostics,
} from '../../core/models';
import { SessionService } from '../../core/session.service';

const HISTORY_LIMIT = 10;
const emptyHistoryMeta = (): PageResult<StorageCleanupRun>['meta'] => ({
  page: 1,
  limit: HISTORY_LIMIT,
  total: 0,
  totalPages: 0,
});

export function storageErrorMessage(error: unknown, fallback: string): string {
  if (!(error instanceof HttpErrorResponse)) return fallback;
  if (error.status === 0)
    return 'Backend tidak dapat dijangkau. Periksa status API lalu coba lagi.';
  if (error.status === 403) return 'Sesi ini tidak memiliki izin Admin untuk operasi storage.';
  if (error.status === 409)
    return 'Cleanup untuk namespace ini sedang berjalan. Muat ulang statusnya.';
  if (error.status === 400)
    return 'Parameter cleanup ditolak backend. Periksa umur minimum dan batch.';
  return fallback;
}

@Injectable()
export class AdminStorageState {
  private readonly api = inject(AdminApiService);
  private readonly session = inject(SessionService);
  private diagnosticsRequest?: Subscription;
  private historyRequest?: Subscription;
  private active = false;

  readonly loading = signal(false);
  readonly historyLoading = signal(false);
  readonly historyLoaded = signal(false);
  readonly error = signal<string | null>(null);
  readonly historyError = signal<string | null>(null);
  readonly diagnostics = signal<StorageDiagnostics | null>(null);
  readonly runs = signal<StorageCleanupRun[]>([]);
  readonly historyMeta = signal(emptyHistoryMeta());
  readonly namespace = signal<StorageCleanupNamespace>('LISTINGS');
  readonly modeFilter = signal<StorageCleanupMode | ''>('');
  readonly triggerFilter = signal<StorageCleanupTrigger | ''>('');
  readonly statusFilter = signal<StorageCleanupRunStatus | ''>('');
  readonly canRead = computed(
    () => this.session.mode() === 'api' && this.session.user().roles.includes('ADMIN'),
  );
  readonly selectedReport = computed(() => {
    const diagnostics = this.diagnostics();
    if (!diagnostics) return null;
    if (this.namespace() === 'LISTINGS') return diagnostics.namespaces.listings;
    if (this.namespace() === 'VERIFICATIONS') return diagnostics.namespaces.verifications;
    return diagnostics.namespaces['fulfillment-evidence'];
  });

  constructor() {
    inject(DestroyRef).onDestroy(() => this.setActive(false));
    effect(() => {
      if (!this.canRead()) this.clearUnavailable();
    });
  }

  setActive(active: boolean): void {
    this.active = active;
    if (active) return;
    this.diagnosticsRequest?.unsubscribe();
    this.historyRequest?.unsubscribe();
    if (this.loading() || this.historyLoading()) this.historyLoaded.set(false);
    this.loading.set(false);
    this.historyLoading.set(false);
  }

  load(onFirstDiagnostics: () => void): void {
    if (!this.active) {
      this.historyLoaded.set(false);
      return;
    }
    if (!this.canRead()) {
      this.clearUnavailable();
      this.error.set(
        'Operasi storage hanya tersedia pada sesi API Admin. Mode demo tidak menjalankan cleanup file.',
      );
      return;
    }

    this.diagnosticsRequest?.unsubscribe();
    const firstLoad = this.diagnostics() === null;
    this.loading.set(true);
    this.diagnosticsRequest = this.api.getStorageDiagnostics().subscribe({
      next: (diagnostics) => {
        if (!this.acceptResponse()) return;
        this.diagnostics.set(diagnostics);
        this.loading.set(false);
        if (firstLoad) onFirstDiagnostics();
      },
      error: (error: unknown) => {
        if (!this.acceptResponse()) return;
        this.error.set(
          storageErrorMessage(error, 'Status storage tidak dapat dimuat dari backend.'),
        );
        this.loading.set(false);
      },
    });
    this.loadHistory('Riwayat cleanup tidak dapat dimuat. Coba perbarui.');
  }

  loadHistory(failureMessage = 'Riwayat cleanup tidak dapat diperbarui.'): void {
    if (!this.active) {
      this.historyLoaded.set(false);
      return;
    }
    if (!this.canRead()) {
      this.clearUnavailable();
      return;
    }
    this.historyRequest?.unsubscribe();
    this.historyLoading.set(true);
    this.historyLoaded.set(false);
    this.historyError.set(null);
    this.runs.set([]);
    this.historyRequest = this.api.listStorageCleanupRuns(this.historyOptions()).subscribe({
      next: (history) => {
        if (!this.acceptResponse()) return;
        this.runs.set(history.items);
        this.historyMeta.set(history.meta);
        this.historyLoading.set(false);
        this.historyLoaded.set(true);
      },
      error: (error: unknown) => {
        if (!this.acceptResponse()) return;
        this.historyMeta.set(emptyHistoryMeta());
        this.historyError.set(storageErrorMessage(error, failureMessage));
        this.historyLoading.set(false);
        this.historyLoaded.set(true);
      },
    });
  }

  private historyOptions(): StorageCleanupHistoryOptions {
    return {
      namespace: this.namespace(),
      mode: this.modeFilter() || undefined,
      trigger: this.triggerFilter() || undefined,
      status: this.statusFilter() || undefined,
      page: this.historyMeta().page,
      limit: HISTORY_LIMIT,
    };
  }

  private acceptResponse(): boolean {
    if (this.canRead()) return this.active;
    this.clearUnavailable();
    return false;
  }

  private clearUnavailable(): void {
    this.diagnosticsRequest?.unsubscribe();
    this.historyRequest?.unsubscribe();
    this.loading.set(false);
    this.historyLoading.set(false);
    this.historyLoaded.set(false);
    this.diagnostics.set(null);
    this.runs.set([]);
    this.historyMeta.set(emptyHistoryMeta());
    this.historyError.set(null);
  }
}
