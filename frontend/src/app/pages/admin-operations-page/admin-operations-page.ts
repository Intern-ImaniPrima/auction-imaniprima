import { DatePipe } from '@angular/common';
import { Component, DestroyRef, OnInit, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { Observable, Subscription, forkJoin } from 'rxjs';
import { AppIcon } from '../../shared/icon/icon';

import { AdminApiService } from '../../core/admin-api.service';
import { settlementTargets, PaymentSettlementTarget } from './admin-settlement-read-model';
import { AdminPaymentConfirmation } from './admin-payment-confirmation';
import { collectPages } from '../../core/pagination';
import { AdminMarketplaceApiService } from '../../core/admin-marketplace-api.service';
import {
  AdminDashboardSummary,
  Asset,
  Auction,
  Bid,
  MarketplaceConfig,
  Notification,
  Order,
  OrderStatus,
  PageResult,
  Payment,
  RentalOrder,
  ServiceRequest,
  VerificationRequest,
  WalletTransaction,
} from '../../core/models';
import { orderCompletionReadiness } from '../../core/order-completion-readiness';
import { SessionService } from '../../core/session.service';
import {
  AdminOrderAction,
  AdminOrderActionConfirmation,
  AdminOrderActionDialog,
  AdminOrderCompletionBlock,
} from '../../shared/admin-order-action-dialog/admin-order-action-dialog';
import { auditCodeLabel } from './admin-audit-read-model';
import { AdminAuditState } from './admin-audit-state';
import { AdminAuditPanel } from './admin-audit-panel';
import {
  ADMIN_MARKET_PAGE_LIMIT as MARKET_PAGE_LIMIT,
  marketAllCount,
  marketPageEnd,
  marketPageStart,
  marketStatusCount,
  pendingFulfillmentCount,
} from './admin-market-read-model';
import { AdminStorageState } from './admin-storage-state';
import { AdminStorageOperations } from './admin-storage-operations';
import { AdminStoragePanel } from './admin-storage-panel';

import { MoneyPipe } from '../../shared/money.pipe';
import { Spinner } from '../../shared/spinner/spinner';
import {
  createIdempotencyKey,
  marketStatusHint,
  orderStatusLabel,
  paymentSettlementErrorMessage,
  paymentStatusHint,
  statusClass,
} from './admin-operations-format';

type AdminSection = 'overview' | 'orders' | 'finance' | 'activity' | 'storage';
type MarketTypeFilter = 'ALL' | 'AUCTION' | 'RENTAL';
type MarketStatusFilter = OrderStatus | '';
type MarketOrderActionTarget =
  | { action: AdminOrderAction; kind: 'AUCTION'; order: Order; subject: string }
  | { action: AdminOrderAction; kind: 'RENTAL'; order: RentalOrder; subject: string };

@Component({
  selector: 'app-admin-operations-page',
  providers: [AdminStorageState, AdminStorageOperations, AdminAuditState],
  imports: [
    Spinner,
    MoneyPipe,
    DatePipe,
    RouterLink,
    AppIcon,
    AdminOrderActionDialog,
    AdminPaymentConfirmation,
    AdminAuditPanel,
    AdminStoragePanel,
  ],
  templateUrl: './admin-operations-page.html',
  styleUrls: [
    './admin-operations-page.scss',
    './admin-operations-finance.scss',
    './admin-operations-mobile.scss',
  ],
})
export class AdminOperationsPage implements OnInit {
  private readonly adminApi = inject(AdminApiService);
  private readonly adminMarketplaceApi = inject(AdminMarketplaceApiService);
  private readonly destroyRef = inject(DestroyRef);
  private marketRequest?: Subscription;
  private readonly route = inject(ActivatedRoute);
  private markAsPaidIdempotencyKey: string | null = null;
  readonly session = inject(SessionService);
  readonly audit = inject(AdminAuditState);
  readonly storage = inject(AdminStorageOperations);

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
  readonly marketCompletionBlock = signal<AdminOrderCompletionBlock | null>(null);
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
    return summary
      ? marketAllCount(summary, 0, 0)
      : marketAllCount(null, this.orderMeta().total, this.rentalMeta().total);
  });
  // Without the global summary, count the visible rows like the other market totals do.
  readonly pendingFulfillment = computed(() => {
    const summary = this.dashboardSummary();
    return summary
      ? pendingFulfillmentCount(summary, [], [])
      : pendingFulfillmentCount(null, this.orders(), this.rentals());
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
  readonly settlementTargets = computed(() =>
    settlementTargets(this.settlementOrders(), this.settlementRentals(), this.payments(), (id) =>
      this.shortIdentifier(id),
    ),
  );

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
  }

  load(successMessage: string | null = null): void {
    this.notice.set(null);
    this.error.set(null);

    if (!this.isAdmin()) {
      this.error.set('Hanya Admin yang bisa membuka halaman operasional.');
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
        if (successMessage) this.notice.set(successMessage);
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
      this.storage.loadStorage();
      return;
    }

    if (this.activeSection() === 'activity') {
      this.audit.loadAuditLogs();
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
    this.storage.setActive(section === 'storage');

    if (section === 'activity' && !this.audit.auditLoaded() && !this.audit.auditLoading()) {
      this.audit.loadAuditLogs();
    }

    if (section === 'finance' && !this.settlementLoaded() && !this.settlementLoading()) {
      this.loadFinanceSettlementQueue();
    }
  }

  loadFinanceSettlementQueue(force = false): void {
    if (this.settlementLoading() || (this.settlementLoaded() && !force)) return;

    this.settlementError.set(null);
    if (!this.isAdmin()) {
      this.settlementError.set('Hanya Admin yang bisa memeriksa pembayaran.');
      return;
    }

    this.settlementLoading.set(true);
    forkJoin({
      config: this.adminMarketplaceApi.getConfig(),
      orders: collectPages((page) =>
        this.adminApi.listOrders({ status: 'PENDING_PAYMENT', page, limit: 100 }),
      ),
      rentals: collectPages((page) =>
        this.adminApi.listRentals({ status: 'PENDING_PAYMENT', page, limit: 100 }),
      ),
    }).subscribe({
      next: ({ config, orders, rentals }) => {
        this.marketplaceConfig.set(config);
        this.settlementOrders.set(orders);
        this.settlementRentals.set(rentals);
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

  readonly marketPageStart = marketPageStart;
  readonly marketPageEnd = marketPageEnd;

  loadMarket(): void {
    this.marketRequest?.unsubscribe();
    this.marketLoading.set(false);
    this.marketError.set(null);

    if (!this.isAdmin()) return;

    this.marketLoading.set(true);
    const actorId = this.session.user().id;
    this.marketRequest = forkJoin({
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
          if (!this.acceptMarketResponse(actorId)) return;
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
          if (!this.acceptMarketResponse(actorId)) return;
          this.marketError.set('Daftar transaksi tidak dapat dimuat dari backend.');
          this.marketLoaded.set(true);
          this.marketLoading.set(false);
        },
      });
  }

  readonly statusClass = statusClass;

  private acceptMarketResponse(actorId: string): boolean {
    if (this.isAdmin() && this.session.user().id === actorId) return true;
    this.orders.set([]);
    this.rentals.set([]);
    this.marketLoading.set(false);
    this.marketLoaded.set(true);
    this.marketError.set('Sesi akun berubah. Muat ulang daftar transaksi.');
    return false;
  }

  readonly orderStatusLabel = orderStatusLabel;

  readonly marketStatusHint = marketStatusHint;

  selectMarketStatus(status: MarketStatusFilter): void {
    if (this.marketStatusFilter() === status && this.marketLoaded()) return;

    this.marketStatusFilter.set(status);
    this.orderMeta.update((meta) => ({ ...meta, page: 1 }));
    this.rentalMeta.update((meta) => ({ ...meta, page: 1 }));
    this.loadMarket();
  }

  private marketStatusTotal(status: OrderStatus): number {
    const summary = this.dashboardSummary();
    return summary
      ? marketStatusCount(summary, [], [], status)
      : marketStatusCount(null, this.orders(), this.rentals(), status);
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
      PERSONAL_ID: 'Identitas pribadi',
      BUSINESS_LICENSE: 'Izin usaha',
      COMPANY_LEGAL_DOCUMENT: 'Dokumen legal perusahaan',
      TAX_DOCUMENT: 'Dokumen perpajakan',
      OTHER: 'Dokumen pendukung lain',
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
    if (mode === 'WALLET') return 'Wallet';
    return 'Pembayaran';
  }

  readonly paymentStatusHint = paymentStatusHint;

  settlementEligibilityLabel(target: PaymentSettlementTarget): string {
    if (target.orderGroupId) return 'Konfirmasi seluruh alokasi sekaligus';
    if (target.existingPayment) {
      return `Sudah memiliki payment ${this.statusLabel(target.existingPayment.status).toLowerCase()}`;
    }
    if (this.isSettlementExpired(target)) return 'Batas pembayaran sudah lewat';
    if (!this.markAsPaidEnabled()) return 'Mode mark-as-paid belum aktif';
    return 'Siap dikonfirmasi Admin';
  }

  canMarkSettlementPaid(target: PaymentSettlementTarget): boolean {
    return (
      this.markAsPaidEnabled() &&
      !target.orderGroupId &&
      !target.existingPayment &&
      !this.isSettlementExpired(target) &&
      this.actionBusy() === null
    );
  }

  requestMarkSettlementPaid(target: PaymentSettlementTarget): void {
    if (!this.canMarkSettlementPaid(target)) return;

    this.markAsPaidIdempotencyKey = this.createIdempotencyKey();
    this.settlementError.set(null);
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
          this.load('Pembayaran berhasil ditandai lunas.');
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
  readonly auditCodeLabel = auditCodeLabel;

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
    if (this.actionBusy()) return;
    if (kind === 'AUCTION') {
      const order = item as Order;
      if (
        (action === 'CANCEL' && !this.canCancelOrder(order)) ||
        (action === 'COMPLETE' && !this.canCompleteOrder(order))
      ) {
        return;
      }

      this.marketCompletionBlock.set(
        action === 'COMPLETE' ? this.completionBlock('AUCTION', order) : null,
      );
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

    this.marketCompletionBlock.set(
      action === 'COMPLETE' ? this.completionBlock('RENTAL', rental) : null,
    );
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
    this.marketCompletionBlock.set(null);
  }

  confirmMarketOrderAction(confirmation: AdminOrderActionConfirmation): void {
    const target = this.marketOrderAction();
    const completionNote = confirmation.completionNote;
    if (!target || target.action !== confirmation.action || this.actionBusy()) return;
    if (confirmation.action === 'COMPLETE' && !completionNote) return;
    if (confirmation.action === 'COMPLETE') {
      const block = this.completionBlock(target.kind, target.order);
      this.marketCompletionBlock.set(block);
      if (block) return;
    }

    this.marketOrderAction.set(null);
    this.marketCompletionBlock.set(null);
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
      successMessage: `Lelang "${auction.title}" ditutup.`,
      failureMessage: 'Lelang tidak dapat ditutup.',
      apiAction: () => this.adminApi.closeAuction(auction.id),
    });
  }

  private completionBlock(
    kind: 'AUCTION' | 'RENTAL',
    item: Order | RentalOrder,
  ): AdminOrderCompletionBlock | null {
    const readiness = orderCompletionReadiness({
      status: item.status,
      vendorId: item.vendorId,
      currentUserId: this.session.user().id,
      isAdmin: this.session.user().roles.includes('ADMIN'),
      scheduledStartAt: item.bookingStartAt,
      scheduledEndAt: item.bookingEndAt,
    });
    if (readiness.allowed) return null;
    return {
      message:
        readiness.blockReason === 'SCHEDULE'
          ? 'Jadwal layanan belum dimulai. Pesanan belum dapat ditandai selesai. Tinjau kembali setelah layanan dimulai dan pemenuhannya sudah diperiksa.'
          : readiness.blockReason === 'ROLE'
            ? 'Akun ini tidak memiliki akses untuk menyelesaikan pesanan.'
            : `${kind === 'RENTAL' ? 'Sewa langsung' : 'Pesanan lelang'} ini tidak lagi berstatus dikonfirmasi. Muat ulang daftar untuk melihat status terbaru.`,
      allowedAt: readiness.blockReason === 'SCHEDULE' ? readiness.allowedAt : null,
    };
  }

  cancelOrder(order: Order, reason?: string): void {
    this.runAction({
      actionKey: `order-cancel-${order.id}`,
      successMessage: `Pesanan lelang #${order.id.slice(-8).toUpperCase()} dibatalkan.`,
      failureMessage: 'Pesanan lelang tidak dapat dibatalkan.',
      apiAction: () => this.adminApi.cancelOrder(order.id, reason),
    });
  }

  completeOrder(order: Order, completionNote: string): void {
    this.runAction({
      actionKey: `order-complete-${order.id}`,
      successMessage: `Pesanan lelang #${order.id.slice(-8).toUpperCase()} diselesaikan.`,
      failureMessage: 'Pesanan lelang tidak dapat diselesaikan.',
      apiAction: () => this.adminApi.completeOrder(order.id, completionNote),
    });
  }

  cancelRental(rental: RentalOrder, reason?: string): void {
    this.runAction({
      actionKey: `rental-cancel-${rental.id}`,
      successMessage: `Sewa langsung #${rental.id.slice(-8).toUpperCase()} dibatalkan.`,
      failureMessage: 'Sewa langsung tidak dapat dibatalkan.',
      apiAction: () => this.adminApi.cancelRental(rental.id, reason),
    });
  }

  completeRental(rental: RentalOrder, completionNote: string): void {
    this.runAction({
      actionKey: `rental-complete-${rental.id}`,
      successMessage: `Sewa langsung #${rental.id.slice(-8).toUpperCase()} diselesaikan.`,
      failureMessage: 'Sewa langsung tidak dapat diselesaikan.',
      apiAction: () => this.adminApi.completeRental(rental.id, completionNote),
    });
  }

  private readonly createIdempotencyKey = createIdempotencyKey;

  private isSettlementExpired(target: PaymentSettlementTarget): boolean {
    return Boolean(
      target.paymentExpiresAt && new Date(target.paymentExpiresAt).getTime() <= Date.now(),
    );
  }

  private readonly paymentSettlementErrorMessage = paymentSettlementErrorMessage;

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
    apiAction: () => Observable<unknown>;
  }): void {
    if (!this.isAdmin()) {
      this.error.set('Tindakan ini hanya bisa dilakukan Admin.');
      return;
    }

    this.notice.set(null);
    this.error.set(null);
    this.actionBusy.set(config.actionKey);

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
