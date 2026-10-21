import { DatePipe } from '@angular/common';
import { Component, OnDestroy, OnInit, computed, effect, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import {
  LucideArrowRight,
  LucideBan,
  LucideCalendarDays,
  LucideCheckCircle2,
  LucideClock3,
  LucideCreditCard,
  LucideGavel,
  LucideReceiptText,
  LucideRefreshCw,
  LucideSearch,
  LucideX,
} from '@lucide/angular';
import { Observable, finalize } from 'rxjs';

import { listingImageUrl as resolveListingImageUrl } from '../../core/listing-media';
import { Order, OrderStatus, RentalOrder } from '../../core/models';
import { NotificationRealtimeService } from '../../core/notification-realtime.service';
import { orderCompletionReadiness } from '../../core/order-completion-readiness';
import {
  OperationsApiService,
  OrderWorkspaceFacets,
  OrderWorkspaceFilters,
  OrderWorkspaceKind,
  OrderWorkspacePage,
  OrderWorkspaceSort,
  OrderWorkspaceStatus,
} from '../../core/operations-api.service';
import { RealtimeOrderUpdate, realtimeOrderUpdate } from '../../core/order-realtime';
import { SessionService } from '../../core/session.service';
import { WorkspaceStoreService } from '../../core/workspace-store.service';
import {
  AdminOrderAction,
  AdminOrderActionConfirmation,
  AdminOrderActionDialog,
} from '../../shared/admin-order-action-dialog/admin-order-action-dialog';

import { BookingRangePipe } from '../../shared/booking-range.pipe';
import { MoneyPipe } from '../../shared/money.pipe';

type OrderKind = 'AUCTION' | 'RENTAL';
type OrderKindFilter = OrderWorkspaceKind;
type OrderFilter = OrderWorkspaceStatus;

interface OrderListItem {
  key: string;
  id: string;
  kind: OrderKind;
  typeLabel: string;
  title: string;
  imageUrl: string | null;
  status: OrderStatus;
  amount: number;
  currency: string;
  buyerId: string;
  vendorId: string;
  counterpartyName: string;
  counterpartyRole: 'Buyer' | 'Seller';
  counterpartyVerified: boolean;
  startAt?: string | null;
  endAt?: string | null;
  completionEndAt?: string | null;
  paymentExpiresAt?: string | null;
  createdAt: string;
  order?: Order;
  rental?: RentalOrder;
}

const GENERIC_ORDER_HINTS = new Set([
  'Pesanan aktif dan sedang menunggu pemenuhan layanan.',
  'Layanan siap dipenuhi sesuai jadwal yang disepakati.',
  'Layanan telah ditandai selesai.',
  'Pesanan tidak lagi diproses.',
]);

@Component({
  selector: 'app-orders-page',
  imports: [
    BookingRangePipe,
    MoneyPipe,
    DatePipe,

    FormsModule,
    RouterLink,
    LucideArrowRight,
    LucideBan,
    LucideCalendarDays,
    LucideCheckCircle2,
    LucideClock3,
    LucideCreditCard,
    LucideGavel,
    LucideReceiptText,
    LucideRefreshCw,
    LucideSearch,
    LucideX,
    AdminOrderActionDialog,
  ],
  templateUrl: './orders-page.html',
  styleUrl: './orders-page.scss',
})
export class OrdersPage implements OnInit, OnDestroy {
  readonly pageSize = 6;
  private readonly notificationRealtime = inject(NotificationRealtimeService);
  private readonly operationsApi = inject(OperationsApiService);
  readonly session = inject(SessionService);
  private readonly store = inject(WorkspaceStoreService);

  readonly apiItems = signal<OrderListItem[]>([]);
  readonly loading = signal(false);
  readonly loadingMore = signal(false);
  readonly loadFailed = signal(false);
  readonly actionBusy = signal<string | null>(null);
  readonly notice = signal<string | null>(null);
  readonly error = signal<string | null>(null);
  readonly searchTerm = signal('');
  readonly activeFilter = signal<OrderFilter>('ALL');
  readonly kindFilter = signal<OrderKindFilter>('ALL');
  readonly sort = signal<OrderWorkspaceSort>('PRIORITY');
  readonly workspacePage = signal(1);
  readonly workspaceTotal = signal(0);
  readonly workspaceFacets = signal<OrderWorkspaceFacets>({
    all: 0,
    actionRequired: 0,
    inProgress: 0,
    completed: 0,
    cancelled: 0,
  });
  readonly confirmation = signal<{ key: string; action: AdminOrderAction } | null>(null);
  private readonly brokenImageKeys = signal<ReadonlySet<string>>(new Set());
  private readonly completionClock = signal(new Date());
  private searchTimer: ReturnType<typeof setTimeout> | null = null;

  readonly filterOptions: ReadonlyArray<{ value: OrderFilter; label: string }> = [
    { value: 'ALL', label: 'Semua' },
    { value: 'ACTION_REQUIRED', label: 'Perlu tindakan' },
    { value: 'IN_PROGRESS', label: 'Berjalan' },
    { value: 'COMPLETED', label: 'Selesai' },
    { value: 'CANCELLED', label: 'Dibatalkan' },
  ];

  readonly items = computed(() => {
    if (this.session.mode() === 'api') return this.apiItems();

    const items = [
      ...this.store.ordersForUser(this.session.user()).map((order) => this.mapAuctionOrder(order)),
      ...this.store
        .rentalsForUser(this.session.user())
        .map((rental) => this.mapRentalOrder(rental)),
    ];

    return items.sort((left, right) => {
      if (this.session.hasRole('VENDOR')) {
        const priority = this.sellerOrderPriority(left) - this.sellerOrderPriority(right);
        if (priority !== 0) return priority;
      }

      return Date.parse(right.createdAt) - Date.parse(left.createdAt);
    });
  });
  readonly filteredItems = computed(() => {
    if (this.session.mode() === 'api') return this.items();

    const search = this.searchTerm().trim().toLocaleLowerCase('id-ID');
    const kind = this.kindFilter();
    const filter = this.activeFilter();

    return this.items().filter((item) => {
      if (kind !== 'ALL' && item.kind !== kind) return false;
      if (!this.matchesFilter(item, filter)) return false;
      if (!search) return true;

      return [item.id, item.title, item.typeLabel, item.counterpartyName]
        .join(' ')
        .toLocaleLowerCase('id-ID')
        .includes(search);
    });
  });
  readonly overview = computed(() => {
    if (this.session.mode() === 'api') {
      const facets = this.workspaceFacets();
      return {
        total: facets.all,
        actionRequired: facets.actionRequired,
        inProgress: facets.inProgress,
        completed: facets.completed,
      };
    }

    const items = this.items();

    return {
      total: items.length,
      actionRequired: items.filter((item) => this.needsAction(item)).length,
      inProgress: items.filter(
        (item) => item.status === 'PENDING_PAYMENT' || item.status === 'CONFIRMED',
      ).length,
      completed: items.filter((item) => item.status === 'COMPLETED').length,
    };
  });
  readonly hasActiveFilters = computed(
    () =>
      Boolean(this.searchTerm().trim()) ||
      this.kindFilter() !== 'ALL' ||
      this.activeFilter() !== 'ALL' ||
      this.sort() !== 'PRIORITY',
  );
  readonly resultTotal = computed(() =>
    this.session.mode() === 'api' ? this.workspaceTotal() : this.filteredItems().length,
  );
  readonly remainingCount = computed(() =>
    Math.max(0, this.workspaceTotal() - this.apiItems().length),
  );
  readonly nextBatchSize = computed(() => Math.min(this.pageSize, this.remainingCount()));
  readonly confirmationItem = computed(() => {
    const confirmation = this.confirmation();
    return confirmation ? this.items().find((item) => item.key === confirmation.key) || null : null;
  });
  readonly pageTitle = computed(() =>
    this.session.hasRole('VENDOR') ? 'Pesanan masuk' : 'Pesanan saya',
  );
  readonly pageSubtitle = computed(() =>
    this.session.hasRole('VENDOR')
      ? 'Pantau pembayaran buyer dan selesaikan layanan yang sudah dikonfirmasi.'
      : 'Lanjutkan pembayaran dan pantau layanan sampai selesai.',
  );

  private lastRealtimeNotificationId = this.notificationRealtime.latestNotification()?.id || null;
  private realtimeWasConnected = this.notificationRealtime.connected();
  private realtimeRefreshSequence = 0;

  constructor() {
    effect((onCleanup) => {
      const intervalId = window.setInterval(() => this.completionClock.set(new Date()), 30_000);
      onCleanup(() => window.clearInterval(intervalId));
    });

    effect(() => {
      const update = realtimeOrderUpdate(this.notificationRealtime.latestNotification());

      if (
        this.session.mode() !== 'api' ||
        !update ||
        update.notificationId === this.lastRealtimeNotificationId
      ) {
        return;
      }

      this.lastRealtimeNotificationId = update.notificationId;
      this.refreshFromRealtime(update);
    });

    effect(() => {
      const connected = this.notificationRealtime.connected();
      const reconnected = connected && !this.realtimeWasConnected;
      this.realtimeWasConnected = connected;

      if (reconnected && this.session.mode() === 'api') {
        this.refreshFromRealtime();
      }
    });
  }

  ngOnInit(): void {
    this.load();
  }

  ngOnDestroy(): void {
    if (this.searchTimer) clearTimeout(this.searchTimer);
  }

  load(): void {
    this.clearFeedback();

    if (this.session.mode() === 'demo') return;

    this.loadWorkspacePage(1, false, true);
  }

  filterCount(filter: OrderFilter): number {
    if (this.session.mode() === 'api') {
      const facets = this.workspaceFacets();
      const values: Record<OrderFilter, number> = {
        ALL: facets.all,
        ACTION_REQUIRED: facets.actionRequired,
        IN_PROGRESS: facets.inProgress,
        COMPLETED: facets.completed,
        CANCELLED: facets.cancelled,
      };
      return values[filter];
    }
    return this.items().filter((item) => this.matchesFilter(item, filter)).length;
  }

  setFilter(filter: OrderFilter): void {
    if (this.activeFilter() === filter) return;
    this.activeFilter.set(filter);
    if (this.session.mode() === 'api') this.loadWorkspacePage(1);
  }

  clearFilters(): void {
    this.searchTerm.set('');
    this.kindFilter.set('ALL');
    this.activeFilter.set('ALL');
    this.sort.set('PRIORITY');
    if (this.session.mode() === 'api') this.loadWorkspacePage(1);
  }

  updateSearch(value: string): void {
    this.searchTerm.set(value);
    if (this.session.mode() !== 'api') return;
    if (this.searchTimer) clearTimeout(this.searchTimer);
    this.searchTimer = setTimeout(() => this.loadWorkspacePage(1), 300);
  }

  updateKind(value: OrderKindFilter): void {
    if (this.kindFilter() === value) return;
    this.kindFilter.set(value);
    if (this.session.mode() === 'api') this.loadWorkspacePage(1);
  }

  updateSort(value: OrderWorkspaceSort): void {
    if (this.sort() === value) return;
    this.sort.set(value);
    if (this.session.mode() === 'api') this.loadWorkspacePage(1);
  }

  showMore(): void {
    if (this.session.mode() !== 'api' || this.loadingMore() || this.remainingCount() === 0) return;
    this.loadWorkspacePage(this.workspacePage() + 1, true);
  }

  statusLabel(status: OrderStatus): string {
    const labels: Record<OrderStatus, string> = {
      PENDING_PAYMENT: 'Menunggu pembayaran',
      CONFIRMED: 'Dikonfirmasi',
      COMPLETED: 'Selesai',
      CANCELLED: 'Dibatalkan',
    };
    return labels[status];
  }

  itemImageUrl(item: OrderListItem): string | null {
    return item.imageUrl && !this.brokenImageKeys().has(item.key) ? item.imageUrl : null;
  }

  markItemImageBroken(item: OrderListItem): void {
    this.brokenImageKeys.update((keys) => new Set([...keys, item.key]));
  }

  currencyPrefix(currency: string): string {
    return currency === 'IDR' ? 'Rp' : currency;
  }

  shortReference(reference: string): string {
    return reference.length > 12 ? reference.slice(-8).toUpperCase() : reference.toUpperCase();
  }

  sellerFulfillmentPosition(item: OrderListItem): number {
    if (item.status === 'PENDING_PAYMENT') return 1;
    if (item.status === 'CONFIRMED') return 2;
    if (item.status === 'COMPLETED') return 4;
    return 0;
  }

  sellerDetailActionLabel(item: OrderListItem): string {
    if (this.needsSellerReadiness(item)) return 'Konfirmasi kesiapan';
    if (item.status === 'CONFIRMED') return 'Tinjau pemenuhan';
    if (item.status === 'COMPLETED') return 'Lihat hasil';
    return 'Tinjau pesanan';
  }

  /** The hint strip is only shown when it tells someone what happens next, not a generic status. */
  showStatusContext(item: OrderListItem): boolean {
    return !GENERIC_ORDER_HINTS.has(this.actionHint(item));
  }

  actionHint(item: OrderListItem): string {
    if (item.status === 'PENDING_PAYMENT') {
      return this.isBuyerSide(item)
        ? 'Pembayaran diperlukan agar seller dapat mulai memenuhi layanan.'
        : 'Menunggu buyer menyelesaikan pembayaran.';
    }
    if (item.status === 'CONFIRMED') {
      if (
        (item.kind === 'RENTAL' && !item.rental?.sellerAcknowledgedAt) ||
        (item.order?.orderType === 'REVERSE_AUCTION' && !item.order.sellerAcknowledgedAt)
      ) {
        return this.isBuyerSide(item)
          ? 'Pembayaran diterima. Menunggu konfirmasi kesiapan seller.'
          : 'Buyer sudah membayar. Konfirmasikan kesiapan layanan Anda.';
      }
      const readiness = this.completionReadiness(item);
      if (!this.isBuyerSide(item) && readiness.blockReason === 'SCHEDULE' && readiness.allowedAt) {
        return `Layanan aktif. Penyelesaian tersedia setelah ${this.formatSchedule(
          readiness.allowedAt,
        )} WIB.`;
      }
      return this.isBuyerSide(item)
        ? 'Pesanan aktif dan sedang menunggu pemenuhan layanan.'
        : 'Layanan siap dipenuhi sesuai jadwal yang disepakati.';
    }
    if (item.status === 'COMPLETED') return 'Layanan telah ditandai selesai.';
    return 'Pesanan tidak lagi diproses.';
  }

  detailRoute(item: OrderListItem): string[] | null {
    if (item.kind === 'AUCTION') return ['/orders', item.id];
    if (item.status === 'PENDING_PAYMENT' && this.isBuyerSide(item)) {
      return ['/checkout/rentals', item.id];
    }
    return ['/orders/rentals', item.id];
  }

  receiptRoute(item: OrderListItem): string[] | null {
    if (item.status !== 'CONFIRMED' && item.status !== 'COMPLETED') return null;
    return item.kind === 'AUCTION'
      ? ['/orders', item.id, 'receipt']
      : ['/orders/rentals', item.id, 'receipt'];
  }

  canPay(item: OrderListItem): boolean {
    return item.status === 'PENDING_PAYMENT' && this.isBuyerSide(item);
  }

  canCancel(item: OrderListItem): boolean {
    return item.status === 'PENDING_PAYMENT';
  }

  canComplete(item: OrderListItem): boolean {
    return this.completionReadiness(item).allowed;
  }

  requestConfirmation(item: OrderListItem, action: AdminOrderAction): void {
    this.confirmation.set({ key: item.key, action });
    this.clearFeedback();
  }

  cancelConfirmation(): void {
    if (this.actionBusy()) return;
    this.confirmation.set(null);
  }

  confirmAction(result: AdminOrderActionConfirmation): void {
    const confirmation = this.confirmation();
    const item = this.confirmationItem();
    const completionNote = result.completionNote;
    if (!confirmation || !item || confirmation.action !== result.action || this.actionBusy())
      return;
    if (result.action === 'COMPLETE' && !completionNote) return;

    this.confirmation.set(null);
    if (result.action === 'CANCEL') this.cancelItem(item, result.reason);
    else this.completeItem(item, completionNote!);
  }

  private cancelItem(item: OrderListItem, reason?: string): void {
    if (this.session.mode() === 'demo') {
      const successful =
        item.kind === 'AUCTION'
          ? this.store.cancelAuctionOrder(this.session.user(), item.id)
          : this.store.cancelRental(item.id);
      if (successful) this.notice.set('Pesanan berhasil dibatalkan.');
      else this.error.set('Pesanan tidak dapat dibatalkan pada status saat ini.');
      return;
    }

    this.actionBusy.set(item.key);
    const request: Observable<Order | RentalOrder> =
      item.kind === 'AUCTION'
        ? this.operationsApi.cancelOrder(item.id, reason)
        : this.operationsApi.cancelRental(item.id, reason);

    request.subscribe({
      next: (updated) => {
        if (item.kind === 'AUCTION') this.replaceOrder(updated as Order);
        else this.replaceRental(updated as RentalOrder);
        this.notice.set('Pesanan berhasil dibatalkan.');
        this.actionBusy.set(null);
        this.loadWorkspacePage(1);
      },
      error: (error) => {
        this.error.set(error?.error?.message || 'Pesanan belum dapat dibatalkan.');
        this.actionBusy.set(null);
      },
    });
  }

  private completeItem(item: OrderListItem, completionNote: string): void {
    if (this.session.mode() === 'demo') {
      const successful =
        item.kind === 'AUCTION'
          ? this.store.completeAuctionOrder(this.session.user(), item.id, completionNote)
          : this.store.completeRentalOrder(this.session.user(), item.id, completionNote);
      if (successful) this.notice.set('Pesanan berhasil ditandai selesai.');
      else this.error.set('Pesanan belum dapat diselesaikan.');
      return;
    }

    this.actionBusy.set(item.key);
    const request: Observable<Order | RentalOrder> =
      item.kind === 'AUCTION'
        ? this.operationsApi.completeOrder(item.id, completionNote)
        : this.operationsApi.completeRental(item.id, completionNote);

    request.subscribe({
      next: (updated) => {
        if (item.kind === 'AUCTION') this.replaceOrder(updated as Order);
        else this.replaceRental(updated as RentalOrder);
        this.notice.set('Pesanan berhasil ditandai selesai.');
        this.actionBusy.set(null);
        this.loadWorkspacePage(1);
      },
      error: (error) => {
        this.error.set(error?.error?.message || 'Pesanan belum dapat diselesaikan.');
        this.actionBusy.set(null);
      },
    });
  }

  private mapAuctionOrder(order: Order): OrderListItem {
    const buyerSide = order.buyerId === this.session.user().id;
    return {
      key: `AUCTION:${order.id}`,
      id: order.id,
      kind: 'AUCTION',
      typeLabel: order.orderType === 'REVERSE_AUCTION' ? 'Lelang balik' : 'Lelang maju',
      title:
        order.serviceRequest?.title ||
        order.auction?.title ||
        order.asset?.name ||
        'Pesanan lelang',
      imageUrl: resolveListingImageUrl(order.asset),
      status: order.status,
      amount: order.amount,
      currency: order.currency,
      buyerId: order.buyerId,
      vendorId: order.vendorId,
      counterpartyName: buyerSide ? order.vendor?.name || 'Seller' : order.buyer?.name || 'Buyer',
      counterpartyRole: buyerSide ? 'Seller' : 'Buyer',
      counterpartyVerified:
        (buyerSide ? order.vendor?.verificationStatus : order.buyer?.verificationStatus) ===
        'VERIFIED',
      startAt: order.bookingStartAt || order.serviceRequest?.startAt || order.availability?.startAt,
      endAt: order.bookingEndAt || order.serviceRequest?.endAt || order.availability?.endAt,
      completionEndAt: order.bookingEndAt,
      paymentExpiresAt: order.paymentExpiresAt,
      createdAt: order.createdAt,
      order,
    };
  }

  private mapRentalOrder(rental: RentalOrder): OrderListItem {
    const buyerSide = rental.buyerId === this.session.user().id;
    return {
      key: `RENTAL:${rental.id}`,
      id: rental.id,
      kind: 'RENTAL',
      typeLabel: 'Sewa langsung',
      title: rental.asset?.name || 'Pesanan sewa',
      imageUrl: resolveListingImageUrl(rental.asset),
      status: rental.status,
      amount: rental.priceAmount,
      currency: rental.currency,
      buyerId: rental.buyerId,
      vendorId: rental.vendorId,
      counterpartyName: buyerSide ? rental.vendor?.name || 'Seller' : rental.buyer?.name || 'Buyer',
      counterpartyRole: buyerSide ? 'Seller' : 'Buyer',
      counterpartyVerified:
        (buyerSide ? rental.vendor?.verificationStatus : rental.buyer?.verificationStatus) ===
        'VERIFIED',
      startAt: rental.bookingStartAt || rental.availability?.startAt,
      endAt: rental.bookingEndAt || rental.availability?.endAt,
      completionEndAt: rental.bookingEndAt,
      paymentExpiresAt: rental.paymentExpiresAt,
      createdAt: rental.createdAt,
      rental,
    };
  }

  private matchesFilter(item: OrderListItem, filter: OrderFilter): boolean {
    if (filter === 'ALL') return true;
    if (filter === 'ACTION_REQUIRED') return this.needsAction(item);
    if (filter === 'IN_PROGRESS') {
      return item.status === 'PENDING_PAYMENT' || item.status === 'CONFIRMED';
    }
    if (filter === 'COMPLETED') return item.status === 'COMPLETED';
    return item.status === 'CANCELLED';
  }

  needsSellerReadiness(item: OrderListItem): boolean {
    return (
      (item.kind === 'RENTAL' || item.order?.orderType === 'REVERSE_AUCTION') &&
      item.status === 'CONFIRMED' &&
      !(item.kind === 'RENTAL'
        ? item.rental?.sellerAcknowledgedAt
        : item.order?.sellerAcknowledgedAt) &&
      item.vendorId === this.session.user().id &&
      this.session.hasRole('VENDOR')
    );
  }

  private needsAction(item: OrderListItem): boolean {
    if (this.isBuyerSide(item)) return item.status === 'PENDING_PAYMENT';
    return (
      this.needsSellerReadiness(item) || (item.status === 'CONFIRMED' && this.canComplete(item))
    );
  }

  private sellerOrderPriority(item: OrderListItem): number {
    if (this.needsAction(item)) return 0;
    if (item.status === 'CONFIRMED') return 1;
    if (item.status === 'PENDING_PAYMENT') return 2;
    if (item.status === 'COMPLETED') return 3;
    return 4;
  }

  private completionReadiness(item: OrderListItem) {
    return orderCompletionReadiness({
      status: item.status,
      vendorId: item.vendorId,
      currentUserId: this.session.user().id,
      isAdmin: this.session.hasRole('ADMIN'),
      scheduledEndAt: item.completionEndAt,
      now: this.completionClock(),
    });
  }

  private formatSchedule(value: Date): string {
    return new Intl.DateTimeFormat('id-ID', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(value);
  }

  private isBuyerSide(item: OrderListItem): boolean {
    return item.buyerId === this.session.user().id;
  }

  private replaceOrder(updated: Order): void {
    this.apiItems.update((items) =>
      items.map((item) =>
        item.kind === 'AUCTION' && item.id === updated.id ? this.mapAuctionOrder(updated) : item,
      ),
    );
  }

  private replaceRental(updated: RentalOrder): void {
    this.apiItems.update((items) =>
      items.map((item) =>
        item.kind === 'RENTAL' && item.id === updated.id ? this.mapRentalOrder(updated) : item,
      ),
    );
  }

  private loadWorkspacePage(page: number, append = false, markLoadFailure = false): void {
    if (append) this.loadingMore.set(true);
    else this.loading.set(true);
    if (markLoadFailure) this.loadFailed.set(false);
    this.error.set(null);

    this.operationsApi
      .listMyOrderWorkspace(this.workspaceFilters(page))
      .pipe(
        finalize(() => {
          if (append) this.loadingMore.set(false);
          else this.loading.set(false);
        }),
      )
      .subscribe({
        next: (result) => {
          this.loadFailed.set(false);
          this.applyWorkspacePage(result, append);
        },
        error: (error) => {
          if (markLoadFailure) this.loadFailed.set(true);
          this.error.set(error?.error?.message || 'Pesanan belum dapat dimuat.');
        },
      });
  }

  private workspaceFilters(page: number): OrderWorkspaceFilters {
    const filters: OrderWorkspaceFilters = {
      statusGroup: this.activeFilter(),
      kind: this.kindFilter(),
      sort: this.sort(),
      page,
      limit: this.pageSize,
    };
    const query = this.searchTerm().trim();
    if (query) filters.query = query;
    return filters;
  }

  private applyWorkspacePage(result: OrderWorkspacePage, append: boolean): void {
    const mapped = result.items.map((item) =>
      item.kind === 'AUCTION' ? this.mapAuctionOrder(item.order) : this.mapRentalOrder(item.rental),
    );
    this.apiItems.update((current) => (append ? [...current, ...mapped] : mapped));
    this.workspacePage.set(result.meta.page);
    this.workspaceTotal.set(result.meta.total);
    this.workspaceFacets.set(result.facets);
  }

  private refreshFromRealtime(update: RealtimeOrderUpdate | null = null): void {
    const sequence = ++this.realtimeRefreshSequence;

    this.operationsApi.listMyOrderWorkspace(this.workspaceFilters(1)).subscribe({
      next: (result) => {
        if (sequence !== this.realtimeRefreshSequence) return;

        this.applyWorkspacePage(result, false);
        if (update) this.notice.set(update.message);
        this.error.set(null);
      },
      error: () => {
        if (sequence !== this.realtimeRefreshSequence || !update) return;

        this.error.set('Perubahan realtime diterima, tetapi daftar terbaru belum dapat dimuat.');
      },
    });
  }

  private clearFeedback(): void {
    this.notice.set(null);
    this.error.set(null);
  }
}
