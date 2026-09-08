import { DatePipe, DecimalPipe } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import {
  LucideActivity,
  LucideBan,
  LucideBellRing,
  LucideCheckCircle2,
  LucideClock3,
  LucideCreditCard,
  LucideDatabase,
  LucideEye,
  LucideGavel,
  LucideHardDrive,
  LucideRefreshCw,
  LucideServer,
  LucideShieldCheck,
  LucideTrash2,
  LucideTriangleAlert,
  LucideWalletCards,
  LucideX,
} from '@lucide/angular';
import { Observable, forkJoin } from 'rxjs';

import { AdminApiService } from '../../core/admin-api.service';
import {
  Asset,
  Auction,
  Bid,
  Notification,
  Order,
  PageResult,
  Payment,
  RentalOrder,
  ServiceRequest,
  StorageCleanupMode,
  StorageCleanupNamespace,
  StorageCleanupRequest,
  StorageCleanupRun,
  StorageCleanupRunStatus,
  StorageCleanupTrigger,
  StorageDiagnostics,
  StorageNamespaceDiagnostics,
  VerificationRequest,
  WalletTransaction,
} from '../../core/models';
import { SessionService } from '../../core/session.service';
import { WorkspaceStoreService } from '../../core/workspace-store.service';
import {
  AdminOrderAction,
  AdminOrderActionConfirmation,
  AdminOrderActionDialog,
} from '../../shared/admin-order-action-dialog/admin-order-action-dialog';

type AdminSection = 'overview' | 'orders' | 'finance' | 'activity' | 'storage';
type StorageAction = 'preview' | 'cleanup';
type StorageModeFilter = StorageCleanupMode | '';
type StorageTriggerFilter = StorageCleanupTrigger | '';
type StorageStatusFilter = StorageCleanupRunStatus | '';
type MarketOrderActionTarget =
  | { action: AdminOrderAction; kind: 'AUCTION'; order: Order; subject: string }
  | { action: AdminOrderAction; kind: 'RENTAL'; order: RentalOrder; subject: string };

const STORAGE_HISTORY_LIMIT = 10;

@Component({
  selector: 'app-admin-operations-page',
  imports: [
    DatePipe,
    DecimalPipe,
    RouterLink,
    LucideActivity,
    LucideBan,
    LucideBellRing,
    LucideCheckCircle2,
    LucideClock3,
    LucideCreditCard,
    LucideDatabase,
    LucideEye,
    LucideGavel,
    LucideHardDrive,
    LucideRefreshCw,
    LucideServer,
    LucideShieldCheck,
    LucideTrash2,
    LucideTriangleAlert,
    LucideWalletCards,
    LucideX,
    AdminOrderActionDialog,
  ],
  templateUrl: './admin-operations-page.html',
  styleUrl: './admin-operations-page.scss',
})
export class AdminOperationsPage implements OnInit {
  private readonly adminApi = inject(AdminApiService);
  private storageCleanupIdempotencyKey: string | null = null;
  readonly session = inject(SessionService);
  readonly store = inject(WorkspaceStoreService);

  readonly activeSection = signal<AdminSection>('overview');
  readonly loading = signal(false);
  readonly actionBusy = signal<string | null>(null);
  readonly notice = signal<string | null>(null);
  readonly error = signal<string | null>(null);

  readonly assets = signal<Asset[]>([]);
  readonly auctions = signal<Auction[]>([]);
  readonly bids = signal<Bid[]>([]);
  readonly orders = signal<Order[]>([]);
  readonly rentals = signal<RentalOrder[]>([]);
  readonly payments = signal<Payment[]>([]);
  readonly serviceRequests = signal<ServiceRequest[]>([]);
  readonly verifications = signal<VerificationRequest[]>([]);
  readonly walletTransactions = signal<WalletTransaction[]>([]);
  readonly notifications = signal<Notification[]>([]);

  readonly storageLoading = signal(false);
  readonly storageHistoryLoading = signal(false);
  readonly storageAction = signal<StorageAction | null>(null);
  readonly storageNotice = signal<string | null>(null);
  readonly storageError = signal<string | null>(null);
  readonly storageDiagnostics = signal<StorageDiagnostics | null>(null);
  readonly storageRuns = signal<StorageCleanupRun[]>([]);
  readonly storageHistoryMeta = signal<PageResult<StorageCleanupRun>['meta']>({
    page: 1,
    limit: STORAGE_HISTORY_LIMIT,
    total: 0,
    totalPages: 0,
  });
  readonly selectedStorageNamespace = signal<StorageCleanupNamespace>('LISTINGS');
  readonly storageMinimumAgeHours = signal(24);
  readonly storageBatchSize = signal(100);
  readonly storageModeFilter = signal<StorageModeFilter>('');
  readonly storageTriggerFilter = signal<StorageTriggerFilter>('');
  readonly storageStatusFilter = signal<StorageStatusFilter>('');
  readonly storagePreview = signal<StorageCleanupRun | null>(null);
  readonly storagePreviewSignature = signal<string | null>(null);
  readonly cleanupConfirmationOpen = signal(false);
  readonly marketOrderAction = signal<MarketOrderActionTarget | null>(null);

  readonly isAdmin = computed(() => this.session.user().roles.includes('ADMIN'));
  readonly canUseStorageOperations = computed(
    () => this.isAdmin() && this.session.mode() === 'api',
  );
  readonly selectedStorageReport = computed<StorageNamespaceDiagnostics | null>(() => {
    const diagnostics = this.storageDiagnostics();
    if (!diagnostics) return null;

    return this.selectedStorageNamespace() === 'LISTINGS'
      ? diagnostics.namespaces.listings
      : diagnostics.namespaces.verifications;
  });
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
  readonly canRunStorageCleanup = computed(
    () =>
      this.storagePreviewIsCurrent() &&
      (this.storagePreview()?.result?.planned ?? 0) > 0 &&
      !this.storageNamespaceBusy() &&
      this.storageAction() === null,
  );
  readonly pendingFulfillment = computed(
    () =>
      this.orders().filter(
        (order) => order.status === 'PENDING_PAYMENT' || order.status === 'CONFIRMED',
      ).length +
      this.rentals().filter(
        (rental) => rental.status === 'PENDING_PAYMENT' || rental.status === 'CONFIRMED',
      ).length,
  );
  readonly successfulPaymentAmount = computed(() =>
    this.payments()
      .filter((payment) => payment.status === 'SUCCEEDED')
      .reduce((total, payment) => total + payment.amount, 0),
  );
  readonly topUpAmount = computed(() =>
    this.walletTransactions()
      .filter((transaction) => transaction.type === 'TOP_UP' && transaction.status === 'SUCCEEDED')
      .reduce((total, transaction) => total + transaction.amount, 0),
  );
  readonly unreadNotifications = computed(
    () => this.notifications().filter((notification) => !notification.readAt).length,
  );
  readonly pendingVerifications = computed(
    () => this.verifications().filter((verification) => verification.status === 'PENDING').length,
  );
  readonly pendingListings = computed(
    () => this.assets().filter((asset) => asset.status === 'PENDING_APPROVAL').length,
  );
  readonly pendingVerificationPreview = computed(() =>
    this.verifications()
      .filter((verification) => verification.status === 'PENDING')
      .slice(0, 5),
  );
  readonly openAuctions = computed(
    () =>
      this.auctions().filter(
        (auction) => auction.status === 'OPEN' || auction.status === 'SCHEDULED',
      ).length,
  );
  readonly openServiceRequests = computed(
    () =>
      this.serviceRequests().filter(
        (request) => request.status === 'OPEN' || request.status === 'ON_AUCTION',
      ).length,
  );
  readonly recentNotifications = computed(() => this.notifications().slice(0, 8));
  readonly recentWalletTransactions = computed(() => this.walletTransactions().slice(0, 8));
  readonly recentBids = computed(() => this.bids().slice(0, 8));

  ngOnInit(): void {
    this.load();
  }

  load(successMessage = 'Data operasional berhasil diperbarui.'): void {
    this.notice.set(null);
    this.error.set(null);

    if (!this.isAdmin()) {
      this.loadDemoWhenAvailable();
      this.error.set('Role Admin diperlukan untuk membuka operasi API.');
      return;
    }

    if (this.session.mode() === 'demo') {
      this.loadDemoWhenAvailable();
      return;
    }

    this.loading.set(true);
    forkJoin({
      assets: this.adminApi.listAssets(),
      auctions: this.adminApi.listAuctions(),
      bids: this.adminApi.listBids(),
      orders: this.adminApi.listOrders(),
      rentals: this.adminApi.listRentals(),
      payments: this.adminApi.listPayments(),
      serviceRequests: this.adminApi.listServiceRequests(),
      verifications: this.adminApi.listVerifications(),
      walletTransactions: this.adminApi.listWalletTransactions(),
      notifications: this.adminApi.listNotifications(),
    }).subscribe({
      next: (result) => {
        this.assets.set(result.assets.items);
        this.auctions.set(result.auctions.items);
        this.bids.set(result.bids.items);
        this.orders.set(result.orders.items);
        this.rentals.set(result.rentals.items);
        this.payments.set(result.payments.items);
        this.serviceRequests.set(result.serviceRequests.items);
        this.verifications.set(result.verifications.items);
        this.walletTransactions.set(result.walletTransactions.items);
        this.notifications.set(result.notifications.items);
        this.notice.set(successMessage);
        this.loading.set(false);
      },
      error: () => {
        this.error.set('Data operasional tidak dapat dimuat dari API.');
        this.loading.set(false);
      },
    });
  }

  refreshActiveSection(): void {
    if (this.activeSection() === 'storage') {
      this.loadStorage();
      return;
    }

    this.load();
  }

  setSection(section: AdminSection): void {
    this.activeSection.set(section);

    if (section === 'storage' && !this.storageDiagnostics() && !this.storageLoading()) {
      this.loadStorage();
    }
  }

  loadStorage(preserveFeedback = false): void {
    if (!this.canUseStorageOperations()) {
      this.storageError.set(
        'Operasi storage hanya tersedia pada sesi API Admin. Mode demo tidak menjalankan cleanup file.',
      );
      return;
    }

    if (!preserveFeedback) {
      this.storageNotice.set(null);
      this.storageError.set(null);
    }

    const firstLoad = this.storageDiagnostics() === null;
    this.storageLoading.set(true);
    forkJoin({
      diagnostics: this.adminApi.getStorageDiagnostics(),
      history: this.adminApi.listStorageCleanupRuns(this.storageHistoryOptions()),
    }).subscribe({
      next: ({ diagnostics, history }) => {
        this.storageDiagnostics.set(diagnostics);
        this.storageRuns.set(history.items);
        this.storageHistoryMeta.set(history.meta);
        this.storageLoading.set(false);

        if (firstLoad) {
          this.applyStorageNamespaceDefaults(diagnostics);
        }
      },
      error: (error: unknown) => {
        this.storageError.set(
          this.storageErrorMessage(error, 'Status storage tidak dapat dimuat dari backend.'),
        );
        this.storageLoading.set(false);
      },
    });
  }

  setStorageNamespace(namespace: StorageCleanupNamespace): void {
    if (namespace === this.selectedStorageNamespace()) return;

    this.selectedStorageNamespace.set(namespace);
    this.invalidateStoragePreview();
    this.applyStorageNamespaceDefaults(this.storageDiagnostics());
    this.storageHistoryMeta.update((meta) => ({ ...meta, page: 1 }));
    this.loadStorageHistory();
  }

  updateStorageMinimumAge(event: Event): void {
    this.storageMinimumAgeHours.set(Number((event.target as HTMLInputElement).value));
    this.invalidateStoragePreview();
  }

  updateStorageBatchSize(event: Event): void {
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
    if (!this.canUseStorageOperations()) {
      this.storageError.set('Login sebagai Admin melalui API untuk menjalankan pratinjau cleanup.');
      return;
    }

    if (!this.storageFormValid()) {
      this.storageError.set('Umur minimum harus 24-8760 jam dan batch harus 1-500 objek.');
      return;
    }

    const request = this.currentStorageRequest();
    this.storageCleanupIdempotencyKey = null;
    this.storageAction.set('preview');
    this.storageNotice.set(null);
    this.storageError.set(null);

    this.adminApi.previewStorageCleanup(request).subscribe({
      next: (run) => {
        this.storagePreview.set(run);
        this.storagePreviewSignature.set(this.storageRequestSignature(request));
        this.storageAction.set(null);
        this.storageNotice.set(
          `Pratinjau selesai. ${run.result?.planned ?? 0} objek memenuhi syarat cleanup.`,
        );
        this.loadStorageHistory();
      },
      error: (error: unknown) => {
        this.storageAction.set(null);
        this.storageError.set(
          this.storageErrorMessage(error, 'Pratinjau cleanup tidak dapat dijalankan.'),
        );
      },
    });
  }

  openCleanupConfirmation(): void {
    if (!this.canRunStorageCleanup()) {
      this.storageError.set(
        'Jalankan pratinjau terbaru terlebih dahulu. Cleanup hanya aktif jika ada objek terencana.',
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
    if (!this.canRunStorageCleanup()) {
      this.cleanupConfirmationOpen.set(false);
      this.storageError.set('Parameter berubah. Jalankan pratinjau ulang sebelum cleanup.');
      return;
    }

    const request = this.currentStorageRequest();
    this.storageCleanupIdempotencyKey ??= this.createIdempotencyKey();
    this.storageAction.set('cleanup');
    this.storageNotice.set(null);
    this.storageError.set(null);

    this.adminApi.runStorageCleanup(request, this.storageCleanupIdempotencyKey).subscribe({
      next: (run) => {
        this.storageCleanupIdempotencyKey = null;
        this.storageAction.set(null);
        this.cleanupConfirmationOpen.set(false);
        this.storagePreview.set(null);
        this.storagePreviewSignature.set(null);
        this.storageNotice.set(
          `Cleanup selesai. ${run.result?.deleted ?? 0} objek dihapus, ${run.result?.failed ?? 0} gagal.`,
        );
        this.loadStorage(true);
      },
      error: (error: unknown) => {
        this.storageAction.set(null);
        this.cleanupConfirmationOpen.set(false);
        this.storageError.set(
          this.storageErrorMessage(error, 'Cleanup storage tidak dapat diselesaikan.'),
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

  statusClass(status: string): string {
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

  displayUser(id: string, name?: string | null): string {
    return name || id;
  }

  storageNamespaceLabel(namespace: StorageCleanupNamespace | string): string {
    return namespace.toUpperCase() === 'LISTINGS' ? 'Media listing' : 'Dokumen verifikasi';
  }

  storageModeLabel(mode: StorageCleanupMode): string {
    return mode === 'DRY_RUN' ? 'Pratinjau' : 'Hapus';
  }

  storageTriggerLabel(trigger: StorageCleanupTrigger): string {
    return trigger === 'ADMIN' ? 'Admin' : 'Terjadwal';
  }

  storageStatusLabel(status: string): string {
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

  storageAlertMessage(code: string): string {
    const messages: Record<string, string> = {
      STORAGE_PROVIDER_UNAVAILABLE: 'Provider penyimpanan tidak dapat dijangkau.',
      STORAGE_INVENTORY_UNAVAILABLE: 'Inventaris file tidak dapat dibaca.',
      STORAGE_MISSING_REFERENCES: 'Database merujuk file yang tidak ditemukan.',
      STORAGE_INVALID_REFERENCES: 'Database memiliki referensi storage yang tidak valid.',
      STORAGE_ELIGIBLE_ORPHANS: 'File tanpa referensi sudah memenuhi syarat cleanup.',
      STORAGE_CLEANUP_FAILED: 'Cleanup storage terakhir gagal.',
      STORAGE_CLEANUP_PARTIAL: 'Cleanup terakhir selesai dengan sebagian kegagalan.',
      STORAGE_CLEANUP_LEASE_EXPIRED: 'Lease cleanup yang sedang berjalan telah kedaluwarsa.',
    };

    return messages[code] ?? 'Ditemukan kondisi storage yang perlu diperiksa.';
  }

  formatBytes(bytes: number | null | undefined): string {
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

  displayCount(value: number | null | undefined): string {
    return value === null || value === undefined ? '-' : value.toLocaleString('id-ID');
  }

  isBusy(actionKey: string): boolean {
    return this.actionBusy() !== null || this.loading() || this.actionBusy() === actionKey;
  }

  canCloseAuction(auction: Auction): boolean {
    return auction.status === 'OPEN' || auction.status === 'SCHEDULED';
  }

  canCancelOrder(order: Order): boolean {
    return order.status === 'PENDING_PAYMENT';
  }

  canCompleteOrder(order: Order): boolean {
    return order.status === 'CONFIRMED';
  }

  canCancelRental(rental: RentalOrder): boolean {
    return rental.status === 'PENDING_PAYMENT';
  }

  canCompleteRental(rental: RentalOrder): boolean {
    return rental.status === 'CONFIRMED';
  }

  closeAuction(auction: Auction): void {
    this.runAction({
      actionKey: `auction-close-${auction.id}`,
      successMessage: `Auction ${auction.id} berhasil ditutup.`,
      failureMessage: 'Auction tidak dapat ditutup.',
      demoAction: () => {
        this.store.closeAuction(auction.id);
        return true;
      },
      apiAction: () => this.adminApi.closeAuction(auction.id),
    });
  }

  requestOrderAction(action: AdminOrderAction, order: Order): void {
    if (this.actionBusy()) return;

    this.marketOrderAction.set({
      action,
      kind: 'AUCTION',
      order,
      subject: order.auction?.title || order.id,
    });
  }

  requestRentalAction(action: AdminOrderAction, rental: RentalOrder): void {
    if (this.actionBusy()) return;

    this.marketOrderAction.set({
      action,
      kind: 'RENTAL',
      order: rental,
      subject: rental.asset?.name || rental.id,
    });
  }

  dismissMarketOrderAction(): void {
    if (!this.actionBusy()) this.marketOrderAction.set(null);
  }

  confirmMarketOrderAction(confirmation: AdminOrderActionConfirmation): void {
    const target = this.marketOrderAction();
    if (!target || target.action !== confirmation.action) return;

    if (confirmation.action === 'CANCEL' && confirmation.reason) {
      target.kind === 'AUCTION'
        ? this.cancelOrder(target.order, confirmation.reason)
        : this.cancelRental(target.order, confirmation.reason);
    } else if (confirmation.action === 'COMPLETE' && confirmation.completionNote) {
      target.kind === 'AUCTION'
        ? this.completeOrder(target.order, confirmation.completionNote)
        : this.completeRental(target.order, confirmation.completionNote);
    } else {
      return;
    }

    this.marketOrderAction.set(null);
  }

  private cancelOrder(order: Order, reason: string): void {
    this.runAction({
      actionKey: `order-cancel-${order.id}`,
      successMessage: `Order auction ${order.id} berhasil dibatalkan.`,
      failureMessage: 'Order auction tidak dapat dibatalkan.',
      demoAction: () => this.store.cancelAuctionOrder(this.session.user(), order.id, reason),
      apiAction: () => this.adminApi.cancelOrder(order.id, reason),
    });
  }

  private completeOrder(order: Order, completionNote: string): void {
    this.runAction({
      actionKey: `order-complete-${order.id}`,
      successMessage: `Order auction ${order.id} berhasil diselesaikan.`,
      failureMessage: 'Order auction tidak dapat diselesaikan.',
      demoAction: () =>
        this.store.completeAuctionOrder(this.session.user(), order.id, completionNote),
      apiAction: () => this.adminApi.completeOrder(order.id, completionNote),
    });
  }

  private cancelRental(rental: RentalOrder, reason: string): void {
    this.runAction({
      actionKey: `rental-cancel-${rental.id}`,
      successMessage: `Sewa langsung ${rental.id} berhasil dibatalkan.`,
      failureMessage: 'Sewa langsung tidak dapat dibatalkan.',
      demoAction: () => this.store.cancelRental(rental.id, reason),
      apiAction: () => this.adminApi.cancelRental(rental.id, reason),
    });
  }

  private completeRental(rental: RentalOrder, completionNote: string): void {
    this.runAction({
      actionKey: `rental-complete-${rental.id}`,
      successMessage: `Sewa langsung ${rental.id} berhasil diselesaikan.`,
      failureMessage: 'Sewa langsung tidak dapat diselesaikan.',
      demoAction: () =>
        this.store.completeRentalOrder(this.session.user(), rental.id, completionNote),
      apiAction: () => this.adminApi.completeRental(rental.id, completionNote),
    });
  }

  private loadStorageHistory(): void {
    if (!this.canUseStorageOperations()) return;

    this.storageHistoryLoading.set(true);
    this.adminApi.listStorageCleanupRuns(this.storageHistoryOptions()).subscribe({
      next: (history) => {
        this.storageRuns.set(history.items);
        this.storageHistoryMeta.set(history.meta);
        this.storageHistoryLoading.set(false);
      },
      error: (error: unknown) => {
        this.storageHistoryLoading.set(false);
        this.storageError.set(
          this.storageErrorMessage(error, 'Riwayat cleanup tidak dapat diperbarui.'),
        );
      },
    });
  }

  private resetAndLoadStorageHistory(): void {
    this.storageHistoryMeta.update((meta) => ({ ...meta, page: 1 }));
    this.loadStorageHistory();
  }

  private storageHistoryOptions() {
    const mode = this.storageModeFilter();
    const trigger = this.storageTriggerFilter();
    const status = this.storageStatusFilter();

    return {
      namespace: this.selectedStorageNamespace(),
      mode: mode || undefined,
      trigger: trigger || undefined,
      status: status || undefined,
      page: this.storageHistoryMeta().page,
      limit: STORAGE_HISTORY_LIMIT,
    };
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
    this.storageCleanupIdempotencyKey = null;
    this.storagePreview.set(null);
    this.storagePreviewSignature.set(null);
    this.cleanupConfirmationOpen.set(false);
  }

  private applyStorageNamespaceDefaults(diagnostics: StorageDiagnostics | null): void {
    if (!diagnostics) return;

    const report =
      this.selectedStorageNamespace() === 'LISTINGS'
        ? diagnostics.namespaces.listings
        : diagnostics.namespaces.verifications;
    this.storageMinimumAgeHours.set(report.minimumOrphanAgeHours);
  }

  private createIdempotencyKey(): string {
    if (typeof globalThis.crypto?.randomUUID === 'function') {
      return globalThis.crypto.randomUUID();
    }

    return `storage-cleanup-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  }

  private storageErrorMessage(error: unknown, fallback: string): string {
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

  private loadDemoWhenAvailable(): void {
    this.assets.set(this.store.assets());
    this.auctions.set(this.store.auctions());
    this.bids.set(this.store.bids());
    this.orders.set(this.store.orders());
    this.rentals.set(this.store.rentals());
    this.payments.set(this.store.payments());
    this.serviceRequests.set(this.store.serviceRequests());
    this.verifications.set(this.store.verifications());
    this.walletTransactions.set(this.store.walletTransactions());
    this.notifications.set(this.store.notifications());
  }

  private runAction(config: {
    actionKey: string;
    successMessage: string;
    failureMessage: string;
    demoAction: () => boolean;
    apiAction: () => Observable<unknown>;
  }): void {
    if (!this.isAdmin()) {
      this.error.set('Role Admin diperlukan untuk tindakan ini.');
      return;
    }

    this.notice.set(null);
    this.error.set(null);
    this.actionBusy.set(config.actionKey);

    if (this.session.mode() === 'demo') {
      const success = config.demoAction();
      this.actionBusy.set(null);

      if (!success) {
        this.error.set(config.failureMessage);
        return;
      }

      this.loadDemoWhenAvailable();
      this.notice.set(config.successMessage);
      return;
    }

    config.apiAction().subscribe({
      next: () => {
        this.actionBusy.set(null);
        this.load(config.successMessage);
      },
      error: () => {
        this.actionBusy.set(null);
        this.error.set(config.failureMessage);
      },
    });
  }
}
