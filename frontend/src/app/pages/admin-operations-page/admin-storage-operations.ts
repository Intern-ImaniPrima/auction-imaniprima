import { DOCUMENT } from '@angular/common';
import { DestroyRef, Injectable, computed, effect, inject, signal, untracked } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { filter, fromEvent, interval, Subscription } from 'rxjs';
import { AdminApiService } from '../../core/admin-api.service';
import { SessionService } from '../../core/session.service';
import {
  StorageCleanupMode,
  StorageCleanupNamespace,
  StorageCleanupRequest,
  StorageCleanupRun,
  StorageCleanupRunStatus,
  StorageCleanupTrigger,
  StorageDiagnostics,
} from '../../core/models';
import { AdminStorageState, storageErrorMessage } from './admin-storage-state';
import {
  createIdempotencyKey,
  formatBytes,
  statusClass,
  storageAlertMessage,
  storageNamespaceLabel,
  storageStatusLabel,
} from './admin-operations-format';
type StorageAction = 'preview' | 'cleanup';
type StorageModeFilter = StorageCleanupMode | '';
type StorageTriggerFilter = StorageCleanupTrigger | '';
type StorageStatusFilter = StorageCleanupRunStatus | '';
@Injectable()
export class AdminStorageOperations {
  private readonly adminApi = inject(AdminApiService);
  private readonly session = inject(SessionService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly active = signal(false);
  private readonly createIdempotencyKey = createIdempotencyKey;
  readonly statusClass = statusClass;
  private readonly storageState = inject(AdminStorageState);

  private storageCleanupAttempt: { key: string; signature: string; actorId: string } | null = null;

  private storagePreviewRequest?: Subscription;

  private storageCleanupRequest?: Subscription;

  private storagePreviewRevision = 0;

  readonly storageLoading = this.storageState.loading;

  readonly storageHistoryLoading = this.storageState.historyLoading;

  readonly storageAction = signal<StorageAction | null>(null);

  readonly storageNotice = signal<string | null>(null);

  readonly storageError = this.storageState.error;

  readonly storageHistoryError = this.storageState.historyError;

  readonly storageDiagnostics = this.storageState.diagnostics;

  readonly storageRuns = this.storageState.runs;

  readonly storageHistoryMeta = this.storageState.historyMeta;

  readonly selectedStorageNamespace = this.storageState.namespace;

  readonly storageMinimumAgeHours = signal(24);

  readonly storageBatchSize = signal(100);

  readonly storageModeFilter = this.storageState.modeFilter;

  readonly storageTriggerFilter = this.storageState.triggerFilter;

  readonly storageStatusFilter = this.storageState.statusFilter;

  readonly storagePreview = signal<StorageCleanupRun | null>(null);

  readonly storagePreviewSignature = signal<string | null>(null);

  readonly storagePreviewActorId = signal<string | null>(null);

  readonly cleanupConfirmationOpen = signal(false);

  readonly canUseStorageOperations = this.storageState.canRead;

  readonly selectedStorageReport = this.storageState.selectedReport;

  readonly storageFormValid = computed(
    () =>
      Number.isFinite(this.storageMinimumAgeHours()) &&
      this.storageMinimumAgeHours() >= 24 &&
      this.storageMinimumAgeHours() <= 8760 &&
      Number.isInteger(this.storageBatchSize()) &&
      this.storageBatchSize() >= 1 &&
      this.storageBatchSize() <= 500,
  );

  readonly storagePreviewIsCurrent = computed(
    () =>
      this.storagePreviewSignature() !== null &&
      this.storagePreviewSignature() === this.currentStorageRequestSignature(),
  );

  readonly storageNamespaceBusy = computed(
    () => this.selectedStorageReport()?.cleanup.status === 'RUNNING',
  );

  readonly storageCleanupRunning = computed(() => {
    const diagnostics = this.storageDiagnostics();
    return (
      diagnostics?.namespaces.listings.cleanup.status === 'RUNNING' ||
      diagnostics?.namespaces.verifications.cleanup.status === 'RUNNING' ||
      diagnostics?.namespaces['fulfillment-evidence'].cleanup.status === 'RUNNING' ||
      this.storageRuns().some((run) => run.status === 'RUNNING')
    );
  });

  readonly canRunStorageCleanup = computed(
    () =>
      !this.destroyRef.destroyed &&
      this.active() &&
      this.canUseStorageOperations() &&
      this.storageFormValid() &&
      this.storagePreviewActorId() === this.session.user().id &&
      this.storagePreviewIsCurrent() &&
      this.storagePreview()?.mode === 'DRY_RUN' &&
      this.storagePreview()?.status === 'SUCCEEDED' &&
      Number.isInteger(this.storagePreview()?.result?.planned) &&
      (this.storagePreview()?.result?.planned ?? 0) > 0 &&
      !this.storageNamespaceBusy() &&
      this.storageAction() === null,
  );

  refreshRunningStorage(): void {
    if (
      !this.active() ||
      !this.canUseStorageOperations() ||
      !this.storageCleanupRunning() ||
      this.storageLoading() ||
      this.storageHistoryLoading() ||
      this.storageAction() !== null
    ) {
      return;
    }

    this.loadStorage(true);
  }

  loadStorage(preserveFeedback = false): void {
    if (!this.canUseStorageOperations()) {
      this.storageError.set('Operasi storage hanya tersedia untuk Admin.');
      return;
    }

    if (!preserveFeedback) {
      this.storageNotice.set(null);
      this.storageError.set(null);
    }

    this.storageState.load(() => this.applyStorageNamespaceDefaults(this.storageDiagnostics()));
  }

  setStorageNamespace(namespace: StorageCleanupNamespace): void {
    if (this.storageAction() === 'cleanup') return;
    if (namespace === this.selectedStorageNamespace()) return;

    this.selectedStorageNamespace.set(namespace);
    this.invalidateStoragePreview();
    this.applyStorageNamespaceDefaults(this.storageDiagnostics());
    this.storageHistoryMeta.update((meta) => ({ ...meta, page: 1 }));
    this.loadStorageHistory();
  }

  updateStorageMinimumAge(event: Event): void {
    if (this.storageAction() === 'cleanup') return;
    this.storageMinimumAgeHours.set(Number((event.target as HTMLInputElement).value));
    this.invalidateStoragePreview();
  }

  updateStorageBatchSize(event: Event): void {
    if (this.storageAction() === 'cleanup') return;
    this.storageBatchSize.set(Number((event.target as HTMLInputElement).value));
    this.invalidateStoragePreview();
  }

  updateStorageModeFilter(event: Event): void {
    this.storageModeFilter.set((event.target as HTMLSelectElement).value as StorageModeFilter);
    this.resetAndLoadStorageHistory();
  }

  updateStorageTriggerFilter(event: Event): void {
    this.storageTriggerFilter.set(
      (event.target as HTMLSelectElement).value as StorageTriggerFilter,
    );
    this.resetAndLoadStorageHistory();
  }

  updateStorageStatusFilter(event: Event): void {
    this.storageStatusFilter.set((event.target as HTMLSelectElement).value as StorageStatusFilter);
    this.resetAndLoadStorageHistory();
  }

  runStoragePreview(): void {
    if (this.destroyRef.destroyed || !this.active() || this.storageAction()) return;
    if (!this.canUseStorageOperations()) {
      this.storageError.set('Masuk sebagai Admin untuk memeriksa file.');
      return;
    }

    if (!this.storageFormValid()) {
      this.storageError.set(
        'Pilih umur file antara 24 dan 8760 jam, serta batas proses antara 1 dan 500 file.',
      );
      return;
    }
    if (this.storageNamespaceBusy()) return;

    const request = this.currentStorageRequest();
    const actorId = this.session.user().id;
    this.invalidateStoragePreview();
    const revision = this.storagePreviewRevision;
    this.storageAction.set('preview');
    this.storageNotice.set(null);
    this.storageError.set(null);

    this.storagePreviewRequest = this.adminApi
      .previewStorageCleanup(request)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (run) => {
          if (!this.acceptStoragePreviewResponse(revision, actorId, request)) return;
          if (
            run.mode !== 'DRY_RUN' ||
            run.status !== 'SUCCEEDED' ||
            this.storageRequestSignature(run) !== this.storageRequestSignature(request)
          ) {
            this.invalidateStoragePreview();
            this.storageError.set(
              'Hasil pratinjau tidak sesuai parameter atau belum berhasil. Jalankan ulang pratinjau.',
            );
            this.loadStorageHistory();
            return;
          }
          this.storagePreview.set(run);
          this.storagePreviewSignature.set(this.storageRequestSignature(request));
          this.storagePreviewActorId.set(actorId);
          this.storageAction.set(null);
          this.storageNotice.set(
            `Pemeriksaan selesai. ${run.result?.planned ?? 0} file bisa dibersihkan. Belum ada file yang dihapus.`,
          );
          this.loadStorageHistory();
        },
        error: (error: unknown) => {
          if (!this.acceptStoragePreviewResponse(revision, actorId, request)) return;
          this.storageAction.set(null);
          this.storageError.set(
            storageErrorMessage(error, 'File belum bisa diperiksa. Coba lagi.'),
          );
        },
      });
  }

  openCleanupConfirmation(): void {
    if (this.storageAction() !== null) return;
    if (!this.canRunStorageCleanup()) {
      this.storageError.set(
        'Periksa file terlebih dahulu. Penghapusan hanya tersedia jika ada file yang bisa dibersihkan.',
      );
      return;
    }

    this.cleanupConfirmationOpen.set(true);
  }

  closeCleanupConfirmation(): void {
    if (this.storageAction() === 'cleanup') return;
    this.cleanupConfirmationOpen.set(false);
  }

  confirmStorageCleanup(): void {
    if (this.storageAction() !== null || this.destroyRef.destroyed) return;
    if (!this.cleanupConfirmationOpen()) return;
    if (!this.canRunStorageCleanup()) {
      this.cleanupConfirmationOpen.set(false);
      this.storageError.set('Pengaturan berubah. Periksa file lagi sebelum menghapus.');
      return;
    }

    const request = this.currentStorageRequest();
    const actorId = this.session.user().id;
    const signature = this.storageRequestSignature(request);
    if (
      this.storageCleanupAttempt?.signature !== signature ||
      this.storageCleanupAttempt.actorId !== actorId
    ) {
      this.storageCleanupAttempt = { key: this.createIdempotencyKey(), signature, actorId };
    }
    const attempt = this.storageCleanupAttempt;
    this.storageAction.set('cleanup');
    this.storageNotice.set(null);
    this.storageError.set(null);

    this.storageCleanupRequest = this.adminApi
      .runStorageCleanup(request, attempt.key)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (run) => {
          if (!this.canUseStorageOperations() || this.session.user().id !== actorId) {
            this.discardStorageCleanupResponse();
            return;
          }
          this.storageCleanupAttempt = null;
          this.storageAction.set(null);
          this.invalidateStoragePreview();
          this.storageNotice.set(
            `Cleanup selesai. ${run.result?.deleted ?? 0} objek dihapus, ${run.result?.failed ?? 0} gagal.`,
          );
          this.loadStorage(true);
        },
        error: (error: unknown) => {
          if (!this.canUseStorageOperations() || this.session.user().id !== actorId) {
            this.discardStorageCleanupResponse();
            return;
          }
          this.storageAction.set(null);
          this.cleanupConfirmationOpen.set(false);
          this.storageError.set(
            storageErrorMessage(error, 'Cleanup storage tidak dapat diselesaikan.'),
          );
        },
      });
  }

  previousStorageHistoryPage(): void {
    const page = this.storageHistoryMeta().page;
    if (page <= 1 || this.storageHistoryLoading()) return;

    this.storageHistoryMeta.update((meta) => ({ ...meta, page: page - 1 }));
    this.loadStorageHistory();
  }

  nextStorageHistoryPage(): void {
    const meta = this.storageHistoryMeta();
    if (meta.page >= meta.totalPages || this.storageHistoryLoading()) return;

    this.storageHistoryMeta.update((current) => ({ ...current, page: current.page + 1 }));
    this.loadStorageHistory();
  }

  readonly storageNamespaceLabel = storageNamespaceLabel;

  storageModeLabel(mode: StorageCleanupMode): string {
    return mode === 'DRY_RUN' ? 'Pratinjau' : 'Hapus';
  }

  storageTriggerLabel(trigger: StorageCleanupTrigger): string {
    return trigger === 'ADMIN' ? 'Admin' : 'Terjadwal';
  }

  readonly storageStatusLabel = storageStatusLabel;

  readonly storageAlertMessage = storageAlertMessage;

  readonly formatBytes = formatBytes;

  displayCount(value: number | null | undefined): string {
    return value === null || value === undefined ? '-' : value.toLocaleString('id-ID');
  }

  private loadStorageHistory(): void {
    this.storageState.loadHistory();
  }

  private resetAndLoadStorageHistory(): void {
    this.storageHistoryMeta.update((meta) => ({ ...meta, page: 1 }));
    this.loadStorageHistory();
  }

  private currentStorageRequest(): StorageCleanupRequest {
    return {
      namespace: this.selectedStorageNamespace(),
      minimumAgeHours: this.storageMinimumAgeHours(),
      batchSize: this.storageBatchSize(),
    };
  }

  private currentStorageRequestSignature(): string {
    return this.storageRequestSignature(this.currentStorageRequest());
  }

  private storageRequestSignature(request: StorageCleanupRequest): string {
    return `${request.namespace}:${request.minimumAgeHours}:${request.batchSize}`;
  }

  private invalidateStoragePreview(): void {
    this.storagePreviewRevision += 1;
    if (this.storageAction() === 'preview') {
      this.storageState.historyLoaded.set(false);
      this.storageAction.set(null);
    }
    this.storagePreviewRequest?.unsubscribe();
    this.storagePreview.set(null);
    this.storagePreviewSignature.set(null);
    this.storagePreviewActorId.set(null);
    this.cleanupConfirmationOpen.set(false);
  }

  private acceptStoragePreviewResponse(
    revision: number,
    actorId: string,
    request: StorageCleanupRequest,
  ): boolean {
    if (revision !== this.storagePreviewRevision) return false;
    if (
      !this.destroyRef.destroyed &&
      this.active() &&
      this.canUseStorageOperations() &&
      this.session.user().id === actorId &&
      this.currentStorageRequestSignature() === this.storageRequestSignature(request)
    )
      return true;
    this.invalidateStoragePreview();
    return false;
  }

  private discardStorageCleanupResponse(): void {
    this.storageAction.set(null);
    this.storageCleanupAttempt = null;
    this.invalidateStoragePreview();
    this.storageState.historyLoaded.set(false);
  }

  private applyStorageNamespaceDefaults(diagnostics: StorageDiagnostics | null): void {
    if (!diagnostics) return;

    const report = this.selectedStorageReport();
    if (!report) return;
    this.storageMinimumAgeHours.set(report.minimumOrphanAgeHours);
  }
  constructor() {
    let storageActorId = this.session.user().id;
    effect(() => {
      const actorId = this.session.user().id;
      const allowed = this.canUseStorageOperations();
      if (!allowed || actorId !== storageActorId) {
        untracked(() => {
          this.invalidateStoragePreview();
          this.storageCleanupRequest?.unsubscribe();
          this.storageAction.set(null);
          this.storageCleanupAttempt = null;
          this.storageNotice.set(null);
          this.storageState.historyLoaded.set(false);
        });
      }
      storageActorId = actorId;
    });
    this.destroyRef.onDestroy(() => {
      this.invalidateStoragePreview();
      this.storageCleanupRequest?.unsubscribe();
      this.storageAction.set(null);
    });
    const doc = inject(DOCUMENT);
    interval(5000)
      .pipe(
        filter(() => doc.visibilityState !== 'hidden'),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe(() => this.refreshRunningStorage());
    fromEvent(doc, 'visibilitychange')
      .pipe(
        filter(() => doc.visibilityState !== 'hidden' && this.active()),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe(() => this.refreshRunningStorage());
  }
  setActive(active: boolean): void {
    this.active.set(active);
    this.storageState.setActive(active);
    if (!active) {
      this.invalidateStoragePreview();
      return;
    }
    if (
      (!this.storageDiagnostics() || !this.storageState.historyLoaded()) &&
      !this.storageLoading() &&
      !this.storageHistoryLoading()
    )
      this.loadStorage();
  }
}
