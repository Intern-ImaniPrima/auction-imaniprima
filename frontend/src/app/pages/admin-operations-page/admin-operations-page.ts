import { DatePipe, DecimalPipe } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { Component, DestroyRef, OnInit, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import {
  LucideActivity,
  LucideBan,
  LucideBoxes,
  LucideCheckCircle2,
  LucideChevronLeft,
  LucideChevronRight,
  LucideClock3,
  LucideCreditCard,
  LucideDatabase,
  LucideEye,
  LucideGavel,
  LucideHardDrive,
  LucidePaperclip,
  LucideRefreshCw,
  LucideSearch,
  LucideServer,
  LucideShieldCheck,
  LucideTrash2,
  LucideTriangleAlert,
  LucideWalletCards,
  LucideX,
} from '@lucide/angular';
import { Observable, catchError, forkJoin, interval, of } from 'rxjs';

import { AdminApiService } from '../../core/admin-api.service';
import { AdminMarketplaceApiService } from '../../core/admin-marketplace-api.service';
import {
  AdminDashboardSummary,
  Asset,
  AuditLog,
  AuditLogListOptions,
  Auction,
  Bid,
  MarketplaceConfig,
  Notification,
  Order,
  OrderStatus,
  PageResult,
  Payment,
  PaymentTargetType,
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
type MarketTypeFilter = 'ALL' | 'AUCTION' | 'RENTAL';
type MarketStatusFilter = OrderStatus | '';
type MarketOrderActionTarget =
  | { action: AdminOrderAction; kind: 'AUCTION'; order: Order; subject: string }
  | { action: AdminOrderAction; kind: 'RENTAL'; order: RentalOrder; subject: string };

interface PaymentSettlementTarget {
  targetType: PaymentTargetType;
  targetId: string;
  kindLabel: string;
  subject: string;
  buyerLabel: string;
  amount: number;
  currency: string;
  createdAt: string;
  paymentExpiresAt?: string | null;
  existingPayment?: Payment;
}

const STORAGE_HISTORY_LIMIT = 10;
const AUDIT_LOG_LIMIT = 20;
const MARKET_PAGE_LIMIT = 10;
const STORAGE_POLL_INTERVAL_MS = 5_000;

@Component({
  selector: 'app-admin-operations-page',
  imports: [
    DatePipe,
    DecimalPipe,
    RouterLink,
    LucideActivity,
    LucideBan,
    LucideBoxes,
    LucideCheckCircle2,
    LucideChevronLeft,
    LucideChevronRight,
    LucideClock3,
    LucideCreditCard,
    LucideDatabase,
    LucideEye,
    LucideGavel,
    LucideHardDrive,
    LucidePaperclip,
    LucideRefreshCw,
    LucideSearch,
    LucideServer,
    LucideShieldCheck,
    LucideTrash2,
    LucideTriangleAlert,
    LucideWalletCards,
    LucideX,
    AdminOrderActionDialog,
  ],
  templateUrl: './admin-operations-page.html',
  styleUrls: [
    './admin-operations-storage.scss',
    './admin-operations-page.scss',
    './admin-operations-finance.scss',
  ],
})
export class AdminOperationsPage implements OnInit {
  private readonly adminApi = inject(AdminApiService);
  private readonly adminMarketplaceApi = inject(AdminMarketplaceApiService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly route = inject(ActivatedRoute);
  private storageCleanupIdempotencyKey: string | null = null;
  private markAsPaidIdempotencyKey: string | null = null;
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
  readonly marketplaceConfig = signal<MarketplaceConfig | null>(null);
  readonly settlementOrders = signal<Order[]>([]);
  readonly settlementRentals = signal<RentalOrder[]>([]);
  readonly settlementLoading = signal(false);
  readonly settlementLoaded = signal(false);
  readonly settlementError = signal<string | null>(null);
  readonly selectedSettlement = signal<PaymentSettlementTarget | null>(null);
  readonly markAsPaidNote = signal('');
  readonly markAsPaidNoteTouched = signal(false);
  readonly serviceRequests = signal<ServiceRequest[]>([]);
  readonly verifications = signal<VerificationRequest[]>([]);
  readonly walletTransactions = signal<WalletTransaction[]>([]);
  readonly notifications = signal<Notification[]>([]);
  readonly dashboardSummary = signal<AdminDashboardSummary | null>(null);

  readonly marketLoading = signal(false);
  readonly marketLoaded = signal(false);
  readonly marketError = signal<string | null>(null);
  readonly marketSearchInput = signal('');
  readonly marketSearch = signal('');
  readonly marketTypeFilter = signal<MarketTypeFilter>('ALL');
  readonly marketStatusFilter = signal<MarketStatusFilter>('');
  readonly marketOrderAction = signal<MarketOrderActionTarget | null>(null);
  readonly orderMeta = signal<PageResult<Order>['meta']>({
    page: 1,
    limit: MARKET_PAGE_LIMIT,
    total: 0,
    totalPages: 0,
  });
  readonly rentalMeta = signal<PageResult<RentalOrder>['meta']>({
    page: 1,
    limit: MARKET_PAGE_LIMIT,
    total: 0,
    totalPages: 0,
  });

  readonly auditLoading = signal(false);
  readonly auditLoaded = signal(false);
  readonly auditError = signal<string | null>(null);
  readonly auditLogs = signal<AuditLog[]>([]);
  readonly auditMeta = signal<PageResult<AuditLog>['meta']>({
    page: 1,
    limit: AUDIT_LOG_LIMIT,
    total: 0,
    totalPages: 0,
  });
  readonly auditActionFilter = signal('');
  readonly auditEntityTypeFilter = signal('');
  readonly auditActorIdFilter = signal('');
  readonly auditEntityIdFilter = signal('');
  readonly auditFromDate = signal('');
  readonly auditToDate = signal('');
  readonly selectedAuditLog = signal<AuditLog | null>(null);
  readonly auditDetailLoading = signal(false);
  readonly auditDetailError = signal<string | null>(null);
  readonly auditEntityTypes = [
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
  ];
  readonly auditVisibleSuccessCount = computed(
    () =>
      this.auditLogs().filter((auditLog) => auditLog.statusCode >= 200 && auditLog.statusCode < 300)
        .length,
  );
  readonly auditVisibleIssueCount = computed(
    () => this.auditLogs().filter((auditLog) => auditLog.statusCode >= 400).length,
  );
  readonly auditActiveFilterCount = computed(
    () =>
      [
        this.auditActionFilter(),
        this.auditEntityTypeFilter(),
        this.auditActorIdFilter(),
        this.auditEntityIdFilter(),
        this.auditFromDate(),
        this.auditToDate(),
      ].filter((value) => value.trim()).length,
  );

  readonly storageLoading = signal(false);
  readonly storageHistoryLoading = signal(false);
  readonly storageAction = signal<StorageAction | null>(null);
  readonly storageNotice = signal<string | null>(null);
  readonly storageError = signal<string | null>(null);
  readonly storageHistoryError = signal<string | null>(null);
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

  readonly isAdmin = computed(() => this.session.user().roles.includes('ADMIN'));
  readonly showAuctionOrders = computed(() => this.marketTypeFilter() !== 'RENTAL');
  readonly showRentalOrders = computed(() => this.marketTypeFilter() !== 'AUCTION');
  readonly marketHasFilters = computed(() =>
    Boolean(this.marketSearch() || this.marketStatusFilter()),
  );
  readonly marketCanReset = computed(
    () =>
      Boolean(
        this.marketSearchInput().trim() || this.marketSearch() || this.marketStatusFilter(),
      ) || this.marketTypeFilter() !== 'ALL',
  );
  readonly marketTotalResults = computed(() => {
    if (this.marketTypeFilter() === 'AUCTION') return this.orderMeta().total;
    if (this.marketTypeFilter() === 'RENTAL') return this.rentalMeta().total;
    return this.orderMeta().total + this.rentalMeta().total;
  });
  readonly marketPendingPaymentCount = computed(() => this.marketStatusTotal('PENDING_PAYMENT'));
  readonly marketConfirmedCount = computed(() => this.marketStatusTotal('CONFIRMED'));
  readonly marketAllCount = computed(() => {
    const summary = this.dashboardSummary();
    if (!summary) return this.orderMeta().total + this.rentalMeta().total;

    return (
      Object.values(summary.orders.auctionOrdersByStatus).reduce(
        (total, count) => total + (count ?? 0),
        0,
      ) +
      Object.values(summary.orders.rentalOrdersByStatus).reduce(
        (total, count) => total + (count ?? 0),
        0,
      )
    );
  });
  readonly canUseStorageOperations = computed(
    () => this.isAdmin() && this.session.mode() === 'api',
  );
  readonly selectedStorageReport = computed<StorageNamespaceDiagnostics | null>(() => {
    const diagnostics = this.storageDiagnostics();
    if (!diagnostics) return null;

    if (this.selectedStorageNamespace() === 'LISTINGS') return diagnostics.namespaces.listings;
    if (this.selectedStorageNamespace() === 'VERIFICATIONS') {
      return diagnostics.namespaces.verifications;
    }
    return diagnostics.namespaces['fulfillment-evidence'];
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
      this.storagePreviewIsCurrent() &&
      (this.storagePreview()?.result?.planned ?? 0) > 0 &&
      !this.storageNamespaceBusy() &&
      this.storageAction() === null,
  );
  readonly pendingFulfillment = computed(() => {
    const summary = this.dashboardSummary();
    if (!summary) {
      return (
        this.store
          .orders()
          .filter((order) => order.status === 'PENDING_PAYMENT' || order.status === 'CONFIRMED')
          .length +
        this.store
          .rentals()
          .filter((rental) => rental.status === 'PENDING_PAYMENT' || rental.status === 'CONFIRMED')
          .length
      );
    }

    return (
      (summary.orders.auctionOrdersByStatus.PENDING_PAYMENT ?? 0) +
      (summary.orders.auctionOrdersByStatus.CONFIRMED ?? 0) +
      (summary.orders.rentalOrdersByStatus.PENDING_PAYMENT ?? 0) +
      (summary.orders.rentalOrdersByStatus.CONFIRMED ?? 0)
    );
  });
  readonly successfulPaymentAmount = computed(() =>
    this.payments()
      .filter((payment) => payment.status === 'SUCCEEDED')
      .reduce((total, payment) => total + payment.amount, 0),
  );
  readonly successfulPaymentCount = computed(
    () => this.payments().filter((payment) => payment.status === 'SUCCEEDED').length,
  );
  readonly pendingPaymentCount = computed(
    () => this.payments().filter((payment) => payment.status === 'PENDING').length,
  );
  readonly pendingPaymentAmount = computed(() =>
    this.payments()
      .filter((payment) => payment.status === 'PENDING')
      .reduce((total, payment) => total + payment.amount, 0),
  );
  readonly failedPaymentCount = computed(
    () => this.payments().filter((payment) => payment.status === 'FAILED').length,
  );
  readonly markAsPaidEnabled = computed(
    () => this.marketplaceConfig()?.paymentSimulationMode === 'MARK_AS_PAID',
  );
  readonly settlementTargets = computed<PaymentSettlementTarget[]>(() => {
    const paymentsByTarget = new Map<string, Payment>();
    for (const payment of this.payments()) {
      const targetId = payment.orderId || payment.rentalOrderId;
      if (targetId) paymentsByTarget.set(`${payment.targetType}:${targetId}`, payment);
    }

    return [
      ...this.settlementOrders().map((order) => ({
        targetType: 'AUCTION_ORDER' as const,
        targetId: order.id,
        kindLabel: 'Pesanan lelang',
        subject:
          order.auction?.title || order.serviceRequest?.title || order.asset?.name || order.id,
        buyerLabel: order.buyer?.name || order.buyer?.email || this.shortIdentifier(order.buyerId),
        amount: order.amount,
        currency: order.currency,
        createdAt: order.createdAt,
        paymentExpiresAt: order.paymentExpiresAt,
        existingPayment: paymentsByTarget.get(`AUCTION_ORDER:${order.id}`),
      })),
      ...this.settlementRentals().map((rental) => ({
        targetType: 'RENTAL_ORDER' as const,
        targetId: rental.id,
        kindLabel: 'Sewa langsung',
        subject: rental.asset?.name || rental.notes || rental.id,
        buyerLabel:
          rental.buyer?.name || rental.buyer?.email || this.shortIdentifier(rental.buyerId),
        amount: rental.priceAmount,
        currency: rental.currency,
        createdAt: rental.createdAt,
        paymentExpiresAt: rental.paymentExpiresAt,
        existingPayment: paymentsByTarget.get(`RENTAL_ORDER:${rental.id}`),
      })),
    ].sort((left, right) => {
      const leftDeadline = left.paymentExpiresAt || left.createdAt;
      const rightDeadline = right.paymentExpiresAt || right.createdAt;
      return new Date(leftDeadline).getTime() - new Date(rightDeadline).getTime();
    });
  });
  readonly markAsPaidNoteError = computed(() => {
    const note = this.markAsPaidNote().trim();
    if (!note) return null;
    if (note.length < 2) return 'Catatan minimal 2 karakter atau kosongkan field.';
    if (note.length > 1000) return 'Catatan maksimal 1.000 karakter.';
    return null;
  });
  readonly topUpAmount = computed(() =>
    this.walletTransactions()
      .filter((transaction) => transaction.type === 'TOP_UP' && transaction.status === 'SUCCEEDED')
      .reduce((total, transaction) => total + transaction.amount, 0),
  );
  readonly walletPaymentAmount = computed(() =>
    this.walletTransactions()
      .filter((transaction) => transaction.type === 'PAYMENT' && transaction.status === 'SUCCEEDED')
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
  readonly priorityWorkCount = computed(
    () => this.pendingFulfillment() + this.pendingVerifications() + this.pendingListings(),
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
  readonly recentWalletTransactions = computed(() => this.walletTransactions().slice(0, 8));
  readonly recentBids = computed(() => this.bids().slice(0, 8));

  ngOnInit(): void {
    this.load();
    const requestedSection = this.route.snapshot.queryParamMap.get('section');
    if (this.isAdminSection(requestedSection)) {
      this.setSection(requestedSection);
    }
    interval(STORAGE_POLL_INTERVAL_MS)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => this.refreshRunningStorage());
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

    this.loadMarket();
    this.loading.set(true);
    forkJoin({
      assets: this.adminApi.listAssets(),
      auctions: this.adminApi.listAuctions(),
      bids: this.adminApi.listBids(),
      dashboardSummary: this.adminApi.getDashboardSummary(),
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
        this.dashboardSummary.set(result.dashboardSummary);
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

    if (this.activeSection() === 'activity') {
      this.loadAuditLogs();
      return;
    }

    if (this.activeSection() === 'finance') {
      this.load();
      this.loadFinanceSettlementQueue(true);
      return;
    }

    this.load();
  }

  setSection(section: AdminSection): void {
    this.activeSection.set(section);

    if (section === 'storage' && !this.storageDiagnostics() && !this.storageLoading()) {
      this.loadStorage();
    }

    if (section === 'activity' && !this.auditLoaded() && !this.auditLoading()) {
      this.loadAuditLogs();
    }

    if (section === 'finance' && !this.settlementLoaded() && !this.settlementLoading()) {
      this.loadFinanceSettlementQueue();
    }
  }

  loadFinanceSettlementQueue(force = false): void {
    if (this.settlementLoading() || (this.settlementLoaded() && !force)) return;

    this.settlementError.set(null);
    if (!this.isAdmin()) {
      this.settlementError.set('Role Admin diperlukan untuk melakukan rekonsiliasi pembayaran.');
      return;
    }

    if (this.session.mode() === 'demo') {
      this.marketplaceConfig.set(this.store.marketplaceConfig());
      this.settlementOrders.set(
        this.store.orders().filter((order) => order.status === 'PENDING_PAYMENT'),
      );
      this.settlementRentals.set(
        this.store.rentals().filter((rental) => rental.status === 'PENDING_PAYMENT'),
      );
      this.settlementLoaded.set(true);
      return;
    }

    this.settlementLoading.set(true);
    forkJoin({
      config: this.adminMarketplaceApi.getConfig(),
      orders: this.adminApi.listOrders({ status: 'PENDING_PAYMENT', page: 1, limit: 100 }),
      rentals: this.adminApi.listRentals({ status: 'PENDING_PAYMENT', page: 1, limit: 100 }),
    }).subscribe({
      next: ({ config, orders, rentals }) => {
        this.marketplaceConfig.set(config);
        this.settlementOrders.set(orders.items);
        this.settlementRentals.set(rentals.items);
        this.settlementLoaded.set(true);
        this.settlementLoading.set(false);
      },
      error: (error: unknown) => {
        this.settlementError.set(
          this.paymentSettlementErrorMessage(error, 'Antrean pembayaran tidak dapat dimuat.'),
        );
        this.settlementLoaded.set(true);
        this.settlementLoading.set(false);
      },
    });
  }

  updateMarketSearchInput(event: Event): void {
    this.marketSearchInput.set((event.target as HTMLInputElement).value);
    this.marketError.set(null);
  }

  updateMarketTypeFilter(event: Event): void {
    this.marketTypeFilter.set((event.target as HTMLSelectElement).value as MarketTypeFilter);
  }

  updateMarketStatusFilter(event: Event): void {
    this.marketStatusFilter.set((event.target as HTMLSelectElement).value as MarketStatusFilter);
    this.resetMarketPages();
    this.loadMarket();
  }

  applyMarketFilters(): void {
    const search = this.marketSearchInput().trim();
    if (search.length === 1) {
      this.marketError.set('Pencarian memerlukan minimal 2 karakter.');
      return;
    }

    this.marketSearch.set(search);
    this.marketSearchInput.set(search);
    this.resetMarketPages();
    this.loadMarket();
  }

  resetMarketFilters(): void {
    this.marketSearchInput.set('');
    this.marketSearch.set('');
    this.marketTypeFilter.set('ALL');
    this.marketStatusFilter.set('');
    this.resetMarketPages();
    this.loadMarket();
  }

  previousOrderPage(): void {
    if (this.orderMeta().page <= 1 || this.marketLoading()) return;
    this.orderMeta.update((meta) => ({ ...meta, page: meta.page - 1 }));
    this.loadMarket();
  }

  nextOrderPage(): void {
    const meta = this.orderMeta();
    if (meta.page >= meta.totalPages || this.marketLoading()) return;
    this.orderMeta.update((current) => ({ ...current, page: current.page + 1 }));
    this.loadMarket();
  }

  previousRentalPage(): void {
    if (this.rentalMeta().page <= 1 || this.marketLoading()) return;
    this.rentalMeta.update((meta) => ({ ...meta, page: meta.page - 1 }));
    this.loadMarket();
  }

  nextRentalPage(): void {
    const meta = this.rentalMeta();
    if (meta.page >= meta.totalPages || this.marketLoading()) return;
    this.rentalMeta.update((current) => ({ ...current, page: current.page + 1 }));
    this.loadMarket();
  }

  marketPageStart(meta: PageResult<unknown>['meta']): number {
    return meta.total === 0 ? 0 : (meta.page - 1) * meta.limit + 1;
  }

  marketPageEnd(meta: PageResult<unknown>['meta']): number {
    return Math.min(meta.page * meta.limit, meta.total);
  }

  loadMarket(): void {
    this.marketError.set(null);

    if (!this.isAdmin() || this.session.mode() === 'demo') {
      this.loadDemoMarket();
      return;
    }

    this.marketLoading.set(true);
    forkJoin({
      orders: this.adminApi.listOrders({
        status: this.marketStatusFilter() || undefined,
        search: this.marketSearch() || undefined,
        page: this.orderMeta().page,
        limit: MARKET_PAGE_LIMIT,
      }),
      rentals: this.adminApi.listRentals({
        status: this.marketStatusFilter() || undefined,
        search: this.marketSearch() || undefined,
        page: this.rentalMeta().page,
        limit: MARKET_PAGE_LIMIT,
      }),
    })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (result) => {
          const orderPage = Math.min(
            result.orders.meta.page,
            Math.max(result.orders.meta.totalPages, 1),
          );
          const rentalPage = Math.min(
            result.rentals.meta.page,
            Math.max(result.rentals.meta.totalPages, 1),
          );

          if (orderPage !== result.orders.meta.page || rentalPage !== result.rentals.meta.page) {
            this.orderMeta.set({ ...result.orders.meta, page: orderPage });
            this.rentalMeta.set({ ...result.rentals.meta, page: rentalPage });
            this.marketLoading.set(false);
            this.loadMarket();
            return;
          }

          this.orders.set(result.orders.items);
          this.orderMeta.set(result.orders.meta);
          this.rentals.set(result.rentals.items);
          this.rentalMeta.set(result.rentals.meta);
          this.marketLoaded.set(true);
          this.marketLoading.set(false);
        },
        error: () => {
          this.marketError.set('Daftar transaksi tidak dapat dimuat dari backend.');
          this.marketLoaded.set(true);
          this.marketLoading.set(false);
        },
      });
  }

  loadAuditLogs(): void {
    if (!this.isAdmin() || this.session.mode() !== 'api') {
      this.auditLogs.set([]);
      this.auditLoaded.set(true);
      this.auditError.set(null);
      return;
    }

    if (this.auditFromDate() && this.auditToDate() && this.auditFromDate() > this.auditToDate()) {
      this.auditError.set('Tanggal mulai tidak boleh melewati tanggal selesai.');
      return;
    }

    this.auditLoading.set(true);
    this.auditError.set(null);
    this.adminApi.listAuditLogs(this.auditLogOptions()).subscribe({
      next: (result) => {
        this.auditLogs.set(result.items);
        this.auditMeta.set(result.meta);
        this.auditLoaded.set(true);
        this.auditLoading.set(false);
      },
      error: () => {
        this.auditError.set('Audit trail tidak dapat dimuat dari backend.');
        this.auditLoaded.set(true);
        this.auditLoading.set(false);
      },
    });
  }

  updateAuditActionFilter(event: Event): void {
    this.auditActionFilter.set((event.target as HTMLInputElement).value);
  }

  updateAuditEntityTypeFilter(event: Event): void {
    this.auditEntityTypeFilter.set((event.target as HTMLSelectElement).value);
  }

  updateAuditActorIdFilter(event: Event): void {
    this.auditActorIdFilter.set((event.target as HTMLInputElement).value);
  }

  updateAuditEntityIdFilter(event: Event): void {
    this.auditEntityIdFilter.set((event.target as HTMLInputElement).value);
  }

  updateAuditFromDate(event: Event): void {
    this.auditFromDate.set((event.target as HTMLInputElement).value);
  }

  updateAuditToDate(event: Event): void {
    this.auditToDate.set((event.target as HTMLInputElement).value);
  }

  applyAuditFilters(): void {
    this.auditMeta.update((meta) => ({ ...meta, page: 1 }));
    this.loadAuditLogs();
  }

  resetAuditFilters(): void {
    this.auditActionFilter.set('');
    this.auditEntityTypeFilter.set('');
    this.auditActorIdFilter.set('');
    this.auditEntityIdFilter.set('');
    this.auditFromDate.set('');
    this.auditToDate.set('');
    this.auditMeta.update((meta) => ({ ...meta, page: 1 }));
    this.loadAuditLogs();
  }

  previousAuditPage(): void {
    const page = this.auditMeta().page;
    if (page <= 1 || this.auditLoading()) return;

    this.auditMeta.update((meta) => ({ ...meta, page: page - 1 }));
    this.loadAuditLogs();
  }

  nextAuditPage(): void {
    const meta = this.auditMeta();
    if (meta.page >= meta.totalPages || this.auditLoading()) return;

    this.auditMeta.update((current) => ({ ...current, page: current.page + 1 }));
    this.loadAuditLogs();
  }

  openAuditDetail(auditLog: AuditLog): void {
    this.selectedAuditLog.set(auditLog);
    this.auditDetailError.set(null);

    if (!this.isAdmin() || this.session.mode() !== 'api') return;

    this.auditDetailLoading.set(true);
    this.adminApi.getAuditLog(auditLog.id).subscribe({
      next: (detail) => {
        this.selectedAuditLog.set(detail);
        this.auditDetailLoading.set(false);
      },
      error: () => {
        this.auditDetailError.set('Detail audit tidak dapat diperbarui dari backend.');
        this.auditDetailLoading.set(false);
      },
    });
  }

  closeAuditDetail(): void {
    if (this.auditDetailLoading()) return;
    this.selectedAuditLog.set(null);
    this.auditDetailError.set(null);
  }

  refreshRunningStorage(): void {
    if (
      this.activeSection() !== 'storage' ||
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
    this.storageHistoryLoading.set(true);
    this.storageHistoryError.set(null);
    forkJoin({
      diagnostics: this.adminApi.getStorageDiagnostics(),
      history: this.adminApi.listStorageCleanupRuns(this.storageHistoryOptions()).pipe(
        catchError(() => {
          this.storageHistoryError.set('Riwayat cleanup tidak dapat dimuat. Coba perbarui.');
          return of(null);
        }),
      ),
    }).subscribe({
      next: ({ diagnostics, history }) => {
        this.storageDiagnostics.set(diagnostics);
        this.storageRuns.set(history?.items ?? []);
        if (history) {
          this.storageHistoryMeta.set(history.meta);
        } else {
          this.storageHistoryMeta.set({
            page: 1,
            limit: STORAGE_HISTORY_LIMIT,
            total: 0,
            totalPages: 0,
          });
        }
        this.storageLoading.set(false);
        this.storageHistoryLoading.set(false);

        if (firstLoad) {
          this.applyStorageNamespaceDefaults(diagnostics);
        }
      },
      error: (error: unknown) => {
        this.storageError.set(
          this.storageErrorMessage(error, 'Status storage tidak dapat dimuat dari backend.'),
        );
        this.storageLoading.set(false);
        this.storageHistoryLoading.set(false);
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
    this.invalidateStoragePreview();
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

  orderStatusLabel(status: OrderStatus): string {
    const labels: Record<OrderStatus, string> = {
      PENDING_PAYMENT: 'Menunggu pembayaran',
      CONFIRMED: 'Dikonfirmasi',
      CANCELLED: 'Dibatalkan',
      COMPLETED: 'Selesai',
    };

    return labels[status];
  }

  marketStatusHint(status: OrderStatus): string {
    const hints: Record<OrderStatus, string> = {
      PENDING_PAYMENT: 'Pantau pembayaran simulasi Buyer.',
      CONFIRMED: 'Tinjau bukti sebelum diselesaikan.',
      CANCELLED: 'Tidak ada tindakan lanjutan.',
      COMPLETED: 'Pemenuhan telah ditutup.',
    };

    return hints[status];
  }

  selectMarketStatus(status: MarketStatusFilter): void {
    if (this.marketStatusFilter() === status && this.marketLoaded()) return;

    this.marketStatusFilter.set(status);
    this.orderMeta.update((meta) => ({ ...meta, page: 1 }));
    this.rentalMeta.update((meta) => ({ ...meta, page: 1 }));
    this.loadMarket();
  }

  private marketStatusTotal(status: OrderStatus): number {
    const summary = this.dashboardSummary();
    if (!summary) {
      return (
        this.orders().filter((order) => order.status === status).length +
        this.rentals().filter((rental) => rental.status === status).length
      );
    }

    return (
      (summary.orders.auctionOrdersByStatus[status] ?? 0) +
      (summary.orders.rentalOrdersByStatus[status] ?? 0)
    );
  }

  statusLabel(status: string): string {
    const labels: Record<string, string> = {
      ACTIVE: 'Aktif',
      OPEN: 'Dibuka',
      SCHEDULED: 'Terjadwal',
      PENDING: 'Menunggu',
      PENDING_PAYMENT: 'Menunggu pembayaran',
      SUBMITTED: 'Diajukan',
      UNDER_REVIEW: 'Sedang ditinjau',
      CONFIRMED: 'Dikonfirmasi',
      COMPLETED: 'Selesai',
      CLOSED: 'Ditutup',
      SUCCEEDED: 'Berhasil',
      APPROVED: 'Disetujui',
      WINNING: 'Unggul',
      CANCELLED: 'Dibatalkan',
      FAILED: 'Gagal',
      REJECTED: 'Ditolak',
      WITHDRAWN: 'Ditarik',
      LOST: 'Tidak terpilih',
    };

    return labels[status] || this.auditCodeLabel(status);
  }

  auctionTypeLabel(type: string): string {
    if (type === 'REVERSE' || type === 'REVERSE_AUCTION') return 'Lelang balik';
    if (type === 'FORWARD' || type === 'FORWARD_AUCTION') return 'Lelang maju';
    return this.auditCodeLabel(type);
  }

  documentTypeLabel(type: string): string {
    const labels: Record<string, string> = {
      ID_CARD: 'Kartu identitas',
      PASSPORT: 'Paspor',
      BUSINESS_LICENSE: 'Izin usaha',
      COMPANY_LEGAL_DOCUMENT: 'Dokumen legal perusahaan',
    };

    return labels[type] || this.auditCodeLabel(type);
  }

  paymentTargetLabel(targetType: string): string {
    return targetType === 'AUCTION_ORDER' ? 'Pesanan lelang' : 'Pesanan sewa';
  }

  paymentSubject(payment: Payment): string {
    return (
      payment.receiptSnapshot?.transaction.title || this.paymentTargetLabel(payment.targetType)
    );
  }

  paymentReference(payment: Payment): string {
    if (payment.receiptNumber) return `Bukti ${payment.receiptNumber}`;
    return this.shortIdentifier(payment.orderId || payment.rentalOrderId || payment.id);
  }

  paymentPayerName(payment: Payment): string {
    return payment.receiptSnapshot?.parties.buyer.name || 'Buyer marketplace';
  }

  paymentPayerDetail(payment: Payment): string {
    return payment.receiptSnapshot?.parties.buyer.email || this.shortIdentifier(payment.payerId);
  }

  paymentSimulationModeLabel(mode?: Payment['simulationMode']): string {
    if (mode === 'MARK_AS_PAID') return 'Ditandai lunas';
    if (mode === 'WALLET') return 'Wallet simulasi';
    return 'Simulasi';
  }

  paymentStatusHint(status: Payment['status']): string {
    const hints: Record<Payment['status'], string> = {
      PENDING: 'Menunggu penyelesaian Buyer.',
      SUCCEEDED: 'Sudah masuk register simulasi.',
      FAILED: 'Perlu diperiksa pada audit trail.',
    };
    return hints[status];
  }

  settlementEligibilityLabel(target: PaymentSettlementTarget): string {
    if (target.existingPayment) {
      return `Sudah memiliki payment ${this.statusLabel(target.existingPayment.status).toLowerCase()}`;
    }
    if (this.isSettlementExpired(target)) return 'Batas pembayaran sudah lewat';
    if (!this.markAsPaidEnabled()) return 'Mode mark-as-paid belum aktif';
    return 'Siap dikonfirmasi Admin';
  }

  canMarkSettlementPaid(target: PaymentSettlementTarget): boolean {
    return (
      this.session.mode() === 'api' &&
      this.markAsPaidEnabled() &&
      !target.existingPayment &&
      !this.isSettlementExpired(target) &&
      this.actionBusy() === null
    );
  }

  requestMarkSettlementPaid(target: PaymentSettlementTarget): void {
    if (!this.canMarkSettlementPaid(target)) return;

    this.markAsPaidIdempotencyKey = this.createIdempotencyKey();
    this.markAsPaidNote.set('');
    this.markAsPaidNoteTouched.set(false);
    this.selectedSettlement.set(target);
  }

  updateMarkAsPaidNote(event: Event): void {
    this.markAsPaidNote.set((event.target as HTMLTextAreaElement).value);
    this.markAsPaidNoteTouched.set(true);
  }

  dismissMarkAsPaid(): void {
    if (this.actionBusy()?.startsWith('payment-mark-paid-')) return;
    this.selectedSettlement.set(null);
    this.markAsPaidNote.set('');
    this.markAsPaidNoteTouched.set(false);
    this.markAsPaidIdempotencyKey = null;
  }

  confirmMarkAsPaid(): void {
    const target = this.selectedSettlement();
    const note = this.markAsPaidNote().trim();
    this.markAsPaidNoteTouched.set(true);
    if (!target || this.markAsPaidNoteError() || !this.canMarkSettlementPaid(target)) return;

    const actionKey = `payment-mark-paid-${target.targetId}`;
    this.markAsPaidIdempotencyKey ||= this.createIdempotencyKey();
    this.notice.set(null);
    this.error.set(null);
    this.settlementError.set(null);
    this.actionBusy.set(actionKey);

    this.adminApi
      .markPaymentAsPaid(
        target.targetType,
        target.targetId,
        note || undefined,
        this.markAsPaidIdempotencyKey,
      )
      .subscribe({
        next: () => {
          this.actionBusy.set(null);
          this.selectedSettlement.set(null);
          this.markAsPaidNote.set('');
          this.markAsPaidNoteTouched.set(false);
          this.markAsPaidIdempotencyKey = null;
          this.load('Pembayaran simulasi berhasil ditandai lunas.');
          this.loadFinanceSettlementQueue(true);
        },
        error: (error: unknown) => {
          this.actionBusy.set(null);
          this.settlementError.set(
            this.paymentSettlementErrorMessage(
              error,
              'Pembayaran tidak dapat ditandai lunas. Periksa status transaksi.',
            ),
          );
        },
      });
  }

  walletTransactionTypeLabel(type: string): string {
    const labels: Record<string, string> = {
      TOP_UP: 'Isi saldo',
      PAYMENT: 'Pembayaran',
      REFUND: 'Pengembalian dana',
    };

    return labels[type] || this.auditCodeLabel(type);
  }

  walletAmountPrefix(type: WalletTransaction['type']): string {
    return type === 'PAYMENT' ? '- ' : '+ ';
  }

  walletReference(type?: string | null, id?: string | null): string {
    if (!type && !id) return 'Catatan internal';
    const label = type ? this.auditCodeLabel(type) : 'Referensi';
    return `${label} · ${this.shortIdentifier(id)}`;
  }

  shortIdentifier(value?: string | null): string {
    if (!value) return '-';
    return value.length > 12 ? `${value.slice(0, 8)}...` : value;
  }

  displayUser(id: string, name?: string | null): string {
    return name || id;
  }

  auditActorLabel(auditLog: AuditLog): string {
    return auditLog.actor?.name || auditLog.actor?.email || auditLog.actorId || 'Sistem';
  }

  auditRoleLabel(role?: string | null): string {
    if (!role) return 'Sistem';
    if (role === 'VENDOR') return 'Seller';
    if (role === 'BUYER') return 'Buyer';
    if (role === 'ADMIN') return 'Administrator';
    return this.auditCodeLabel(role);
  }

  auditActivityTitle(action: string): string {
    const labels: Record<string, string> = {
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
      PAYMENT_CREATE: 'Pembayaran simulasi dibuat',
      PAYMENT_MARKED_AS_PAID: 'Pembayaran ditandai lunas',
      RENTAL_PAYMENT_EXPIRED: 'Batas pembayaran sewa berakhir',
      USER_ROLES: 'Hak akses pengguna diperbarui',
      WALLET_PAYMENT_SUCCEEDED: 'Pembayaran wallet berhasil',
      WALLET_TOP_UP: 'Saldo wallet ditambahkan',
    };

    const baseAction = action.endsWith('_REPLAYED') ? action.slice(0, -9) : action;
    const label = labels[baseAction] || this.auditCodeLabel(baseAction);
    return action.endsWith('_REPLAYED') ? `${label} (diproses ulang)` : label;
  }

  auditEntityLabel(entityType: string): string {
    const labels: Record<string, string> = {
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
    return labels[entityType] || this.auditCodeLabel(entityType);
  }

  auditActivitySummary(auditLog: AuditLog): string {
    if (auditLog.statusCode >= 500) return 'Proses gagal dan memerlukan pemeriksaan.';
    if (auditLog.statusCode >= 400) return 'Permintaan ditolak oleh aturan sistem.';
    if (auditLog.statusCode >= 300) return 'Permintaan dialihkan dan tetap tercatat.';
    return 'Tindakan diproses dan tercatat oleh backend.';
  }

  auditCodeLabel(value: string): string {
    return value
      .toLowerCase()
      .split('_')
      .filter(Boolean)
      .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
      .join(' ');
  }

  auditResultLabel(statusCode: number): string {
    if (statusCode >= 200 && statusCode < 300) return 'Berhasil';
    if (statusCode >= 300 && statusCode < 400) return 'Dialihkan';
    if (statusCode >= 400 && statusCode < 500) return 'Ditolak';
    if (statusCode >= 500) return 'Gagal';
    return 'Dicatat';
  }

  auditStatusClass(statusCode: number): string {
    if (statusCode >= 200 && statusCode < 300) return 'ok';
    if (statusCode >= 400) return 'stop';
    return 'wait';
  }

  auditMetadataValue(auditLog: AuditLog, key: string): string {
    const value = auditLog.metadata?.[key];
    if (value === null || value === undefined || value === '') return '-';
    if (typeof value === 'object') return JSON.stringify(value);
    return String(value);
  }

  formatAuditMetadata(metadata: Record<string, unknown> | null | undefined): string {
    return JSON.stringify(metadata ?? {}, null, 2) ?? '{}';
  }

  storageNamespaceLabel(namespace: StorageCleanupNamespace | string): string {
    const labels: Record<string, string> = {
      LISTINGS: 'Media listing',
      VERIFICATIONS: 'Dokumen verifikasi',
      FULFILLMENT_EVIDENCE: 'Bukti pemenuhan',
      'FULFILLMENT-EVIDENCE': 'Bukti pemenuhan',
    };
    return labels[namespace.toUpperCase()] || namespace;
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

  requestMarketOrderAction(
    action: AdminOrderAction,
    kind: 'AUCTION' | 'RENTAL',
    item: Order | RentalOrder,
  ): void {
    if (kind === 'AUCTION') {
      const order = item as Order;
      if (
        (action === 'CANCEL' && !this.canCancelOrder(order)) ||
        (action === 'COMPLETE' && !this.canCompleteOrder(order))
      ) {
        return;
      }

      this.marketOrderAction.set({
        action,
        kind,
        order,
        subject: order.auction?.title || order.serviceRequest?.title || order.id,
      });
      return;
    }

    const rental = item as RentalOrder;
    if (
      (action === 'CANCEL' && !this.canCancelRental(rental)) ||
      (action === 'COMPLETE' && !this.canCompleteRental(rental))
    ) {
      return;
    }

    this.marketOrderAction.set({
      action,
      kind,
      order: rental,
      subject: rental.asset?.name || rental.id,
    });
  }

  dismissMarketOrderAction(): void {
    if (this.actionBusy()) return;
    this.marketOrderAction.set(null);
  }

  confirmMarketOrderAction(confirmation: AdminOrderActionConfirmation): void {
    const target = this.marketOrderAction();
    const completionNote = confirmation.completionNote;
    if (!target || target.action !== confirmation.action || this.actionBusy()) return;
    if (confirmation.action === 'COMPLETE' && !completionNote) return;

    this.marketOrderAction.set(null);
    if (target.kind === 'AUCTION') {
      if (confirmation.action === 'CANCEL') {
        this.cancelOrder(target.order, confirmation.reason);
      } else {
        this.completeOrder(target.order, completionNote!);
      }
      return;
    }

    if (confirmation.action === 'CANCEL') {
      this.cancelRental(target.order, confirmation.reason);
    } else {
      this.completeRental(target.order, completionNote!);
    }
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

  cancelOrder(order: Order, reason?: string): void {
    this.runAction({
      actionKey: `order-cancel-${order.id}`,
      successMessage: `Order auction ${order.id} berhasil dibatalkan.`,
      failureMessage: 'Order auction tidak dapat dibatalkan.',
      demoAction: () => this.store.cancelAuctionOrder(this.session.user(), order.id),
      apiAction: () => this.adminApi.cancelOrder(order.id, reason),
    });
  }

  completeOrder(order: Order, completionNote: string): void {
    this.runAction({
      actionKey: `order-complete-${order.id}`,
      successMessage: `Order auction ${order.id} berhasil diselesaikan.`,
      failureMessage: 'Order auction tidak dapat diselesaikan.',
      demoAction: () =>
        this.store.completeAuctionOrder(this.session.user(), order.id, completionNote),
      apiAction: () => this.adminApi.completeOrder(order.id, completionNote),
    });
  }

  cancelRental(rental: RentalOrder, reason?: string): void {
    this.runAction({
      actionKey: `rental-cancel-${rental.id}`,
      successMessage: `Sewa langsung ${rental.id} berhasil dibatalkan.`,
      failureMessage: 'Sewa langsung tidak dapat dibatalkan.',
      demoAction: () => this.store.cancelRental(rental.id),
      apiAction: () => this.adminApi.cancelRental(rental.id, reason),
    });
  }

  completeRental(rental: RentalOrder, completionNote: string): void {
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
    this.storageHistoryError.set(null);
    this.storageRuns.set([]);
    this.adminApi.listStorageCleanupRuns(this.storageHistoryOptions()).subscribe({
      next: (history) => {
        this.storageRuns.set(history.items);
        this.storageHistoryMeta.set(history.meta);
        this.storageHistoryLoading.set(false);
      },
      error: (error: unknown) => {
        this.storageHistoryLoading.set(false);
        this.storageHistoryMeta.set({
          page: 1,
          limit: STORAGE_HISTORY_LIMIT,
          total: 0,
          totalPages: 0,
        });
        this.storageHistoryError.set(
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

  private auditLogOptions(): AuditLogListOptions {
    const action = this.auditActionFilter().trim();
    const entityType = this.auditEntityTypeFilter().trim();
    const actorId = this.auditActorIdFilter().trim();
    const entityId = this.auditEntityIdFilter().trim();
    const from = this.auditFromDate();
    const to = this.auditToDate();

    return {
      action: action ? action.toUpperCase() : undefined,
      entityType: entityType || undefined,
      actorId: actorId || undefined,
      entityId: entityId || undefined,
      from: from ? this.auditDateBoundary(from, false) : undefined,
      to: to ? this.auditDateBoundary(to, true) : undefined,
      page: this.auditMeta().page,
      limit: AUDIT_LOG_LIMIT,
    };
  }

  private auditDateBoundary(value: string, endOfDay: boolean): string {
    const date = new Date(`${value}T00:00:00`);
    if (endOfDay) {
      date.setHours(23, 59, 59, 999);
    }
    return date.toISOString();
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

    const report = this.selectedStorageReport();
    if (!report) return;
    this.storageMinimumAgeHours.set(report.minimumOrphanAgeHours);
  }

  private createIdempotencyKey(): string {
    if (typeof globalThis.crypto?.randomUUID === 'function') {
      return globalThis.crypto.randomUUID();
    }

    return `admin-action-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  }

  private isSettlementExpired(target: PaymentSettlementTarget): boolean {
    return Boolean(
      target.paymentExpiresAt && new Date(target.paymentExpiresAt).getTime() <= Date.now(),
    );
  }

  private paymentSettlementErrorMessage(error: unknown, fallback: string): string {
    if (!(error instanceof HttpErrorResponse)) return fallback;
    if (error.status === 0)
      return 'Backend tidak dapat dijangkau. Tindakan dapat dicoba ulang dengan referensi yang sama.';
    if (error.status === 403) return 'Sesi ini tidak memiliki izin Admin untuk mark-as-paid.';
    if (error.status === 409)
      return 'Status transaksi atau mode pembayaran sudah berubah. Muat ulang antrean sebelum mencoba lagi.';
    if (error.status === 400) return 'Catatan atau target pembayaran ditolak oleh backend.';
    return fallback;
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
    this.loadDemoMarket();
    this.payments.set(this.store.payments());
    this.serviceRequests.set(this.store.serviceRequests());
    this.verifications.set(this.store.verifications());
    this.walletTransactions.set(this.store.walletTransactions());
    this.notifications.set(this.store.notifications());
  }

  private loadDemoMarket(): void {
    const search = this.marketSearch().toLocaleLowerCase('id-ID');
    const status = this.marketStatusFilter();
    const orders = this.store.orders().filter((order) => {
      if (status && order.status !== status) return false;
      if (!search) return true;

      return [
        order.id,
        order.auction?.title,
        order.serviceRequest?.title,
        order.asset?.name,
        order.buyer?.name,
        order.buyer?.email,
        order.vendor?.name,
        order.vendor?.email,
        order.notes,
      ]
        .filter(Boolean)
        .join(' ')
        .toLocaleLowerCase('id-ID')
        .includes(search);
    });
    const rentals = this.store.rentals().filter((rental) => {
      if (status && rental.status !== status) return false;
      if (!search) return true;

      return [
        rental.id,
        rental.asset?.name,
        rental.buyer?.name,
        rental.buyer?.email,
        rental.vendor?.name,
        rental.vendor?.email,
        rental.notes,
      ]
        .filter(Boolean)
        .join(' ')
        .toLocaleLowerCase('id-ID')
        .includes(search);
    });

    const orderPage = this.paginateMarketItems(orders, this.orderMeta().page);
    const rentalPage = this.paginateMarketItems(rentals, this.rentalMeta().page);
    this.orders.set(orderPage.items);
    this.orderMeta.set(orderPage.meta);
    this.rentals.set(rentalPage.items);
    this.rentalMeta.set(rentalPage.meta);
    this.marketLoaded.set(true);
    this.marketLoading.set(false);
  }

  private paginateMarketItems<T>(items: T[], requestedPage: number): PageResult<T> {
    const totalPages = Math.ceil(items.length / MARKET_PAGE_LIMIT);
    const page = Math.min(requestedPage, Math.max(totalPages, 1));
    const start = (page - 1) * MARKET_PAGE_LIMIT;

    return {
      items: items.slice(start, start + MARKET_PAGE_LIMIT),
      meta: {
        page,
        limit: MARKET_PAGE_LIMIT,
        total: items.length,
        totalPages,
      },
    };
  }

  private resetMarketPages(): void {
    this.orderMeta.update((meta) => ({ ...meta, page: 1 }));
    this.rentalMeta.update((meta) => ({ ...meta, page: 1 }));
  }

  private isAdminSection(value: string | null): value is AdminSection {
    return ['overview', 'orders', 'finance', 'activity', 'storage'].includes(value || '');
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
