import { DatePipe, DecimalPipe } from '@angular/common';
import { Component, OnInit, computed, effect, inject, signal } from '@angular/core';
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
  LucideUserRound,
  LucideX,
} from '@lucide/angular';
import { Observable, forkJoin } from 'rxjs';

import { listingImageUrl as resolveListingImageUrl } from '../../core/listing-media';
import { Order, OrderStatus, RentalOrder } from '../../core/models';
import { NotificationRealtimeService } from '../../core/notification-realtime.service';
import { orderCompletionReadiness } from '../../core/order-completion-readiness';
import { OperationsApiService } from '../../core/operations-api.service';
import { RealtimeOrderUpdate, realtimeOrderUpdate } from '../../core/order-realtime';
import { SessionService } from '../../core/session.service';
import { WorkspaceStoreService } from '../../core/workspace-store.service';
import {
  AdminOrderAction,
  AdminOrderActionConfirmation,
  AdminOrderActionDialog,
} from '../../shared/admin-order-action-dialog/admin-order-action-dialog';

type OrderKind = 'AUCTION' | 'RENTAL';
type OrderKindFilter = 'ALL' | OrderKind;
type OrderFilter = 'ALL' | 'ACTION_REQUIRED' | 'IN_PROGRESS' | 'COMPLETED' | 'CANCELLED';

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

@Component({
  selector: 'app-orders-page',
  imports: [
    DatePipe,
    DecimalPipe,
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
    LucideUserRound,
    LucideX,
    AdminOrderActionDialog,
  ],
  templateUrl: './orders-page.html',
  styleUrl: './orders-page.scss',
})
export class OrdersPage implements OnInit {
  private readonly notificationRealtime = inject(NotificationRealtimeService);
  private readonly operationsApi = inject(OperationsApiService);
  readonly session = inject(SessionService);
  private readonly store = inject(WorkspaceStoreService);

  readonly apiOrders = signal<Order[]>([]);
  readonly apiRentals = signal<RentalOrder[]>([]);
  readonly loading = signal(false);
  readonly loadFailed = signal(false);
  readonly actionBusy = signal<string | null>(null);
  readonly notice = signal<string | null>(null);
  readonly error = signal<string | null>(null);
  readonly searchTerm = signal('');
  readonly activeFilter = signal<OrderFilter>('ALL');
  readonly kindFilter = signal<OrderKindFilter>('ALL');
  readonly confirmation = signal<{ key: string; action: AdminOrderAction } | null>(null);
  private readonly brokenImageKeys = signal<ReadonlySet<string>>(new Set());
  private readonly completionClock = signal(new Date());

  readonly filterOptions: ReadonlyArray<{ value: OrderFilter; label: string }> = [
    { value: 'ALL', label: 'Semua' },
    { value: 'ACTION_REQUIRED', label: 'Perlu tindakan' },
    { value: 'IN_PROGRESS', label: 'Berjalan' },
    { value: 'COMPLETED', label: 'Selesai' },
    { value: 'CANCELLED', label: 'Dibatalkan' },
  ];

  readonly orders = computed(() =>
    this.session.mode() === 'demo'
      ? this.store.ordersForUser(this.session.user())
      : this.apiOrders(),
  );
  readonly rentals = computed(() =>
    this.session.mode() === 'demo'
      ? this.store.rentalsForUser(this.session.user())
      : this.apiRentals(),
  );
  readonly items = computed(() => {
    const items = [
      ...this.orders().map((order) => this.mapAuctionOrder(order)),
      ...this.rentals().map((rental) => this.mapRentalOrder(rental)),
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
      this.activeFilter() !== 'ALL',
  );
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

  load(): void {
    this.clearFeedback();

    if (this.session.mode() === 'demo') return;

    this.loading.set(true);
    this.loadFailed.set(false);
    forkJoin({
      orders: this.operationsApi.listMyOrders(),
      rentals: this.operationsApi.listMyRentals(),
    }).subscribe({
      next: ({ orders, rentals }) => {
        this.loadFailed.set(false);
        this.apiOrders.set(orders.items);
        this.apiRentals.set(rentals.items);
        this.loading.set(false);
      },
      error: (error) => {
        this.loadFailed.set(true);
        this.error.set(error?.error?.message || 'Pesanan belum dapat dimuat.');
        this.loading.set(false);
      },
    });
  }

  filterCount(filter: OrderFilter): number {
    return this.items().filter((item) => this.matchesFilter(item, filter)).length;
  }

  setFilter(filter: OrderFilter): void {
    this.activeFilter.set(filter);
  }

  clearFilters(): void {
    this.searchTerm.set('');
    this.kindFilter.set('ALL');
    this.activeFilter.set('ALL');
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
    if (item.status === 'CONFIRMED') return 'Tinjau pemenuhan';
    if (item.status === 'COMPLETED') return 'Lihat hasil';
    return 'Tinjau pesanan';
  }

  actionHint(item: OrderListItem): string {
    if (item.status === 'PENDING_PAYMENT') {
      return this.isBuyerSide(item)
        ? 'Pembayaran diperlukan agar seller dapat mulai memenuhi layanan.'
        : 'Menunggu buyer menyelesaikan pembayaran simulasi.';
    }
    if (item.status === 'CONFIRMED') {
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

  private needsAction(item: OrderListItem): boolean {
    if (this.isBuyerSide(item)) return item.status === 'PENDING_PAYMENT';
    return item.status === 'CONFIRMED' && this.canComplete(item);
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
    this.apiOrders.update((items) =>
      items.map((item) => (item.id === updated.id ? updated : item)),
    );
  }

  private replaceRental(updated: RentalOrder): void {
    this.apiRentals.update((items) =>
      items.map((item) => (item.id === updated.id ? updated : item)),
    );
  }

  private refreshFromRealtime(update: RealtimeOrderUpdate | null = null): void {
    const sequence = ++this.realtimeRefreshSequence;

    forkJoin({
      orders: this.operationsApi.listMyOrders(),
      rentals: this.operationsApi.listMyRentals(),
    }).subscribe({
      next: ({ orders, rentals }) => {
        if (sequence !== this.realtimeRefreshSequence) return;

        this.apiOrders.set(orders.items);
        this.apiRentals.set(rentals.items);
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
