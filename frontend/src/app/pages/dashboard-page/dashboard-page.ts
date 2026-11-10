import { DatePipe } from '@angular/common';
import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AppIcon } from '../../shared/icon/icon';
import { catchError, finalize, forkJoin, map, of, switchMap } from 'rxjs';

import { AdminApiService } from '../../core/admin-api.service';
import { FinanceApiService } from '../../core/finance-api.service';
import { listingThumbnailUrl } from '../../core/listing-media';
import { MarketApiService } from '../../core/market-api.service';
import {
  AdminDashboardSummary,
  Asset,
  Auction,
  Availability,
  Notification,
  Order,
  RentalOrder,
  ServiceRequest,
  Wallet,
} from '../../core/models';
import { OperationsApiService } from '../../core/operations-api.service';
import { orderCompletionReadiness } from '../../core/order-completion-readiness';
import { SellerApiService } from '../../core/seller-api.service';
import { SessionService } from '../../core/session.service';
import { WorkspaceStoreService } from '../../core/workspace-store.service';
import { MoneyPipe } from '../../shared/money.pipe';

interface BuyerActivity {
  id: string;
  kind: 'AUCTION' | 'RENTAL';
  title: string;
  status: Order['status'] | RentalOrder['status'];
  amount: number;
  currency: string;
  createdAt: string;
  route: string[];
}

@Component({
  selector: 'app-dashboard-page',
  imports: [MoneyPipe, DatePipe, RouterLink, AppIcon],
  templateUrl: './dashboard-page.html',
  styleUrls: [
    './dashboard-page.scss',
    './dashboard-buyer.scss',
    './dashboard-mobile.scss',
    './dashboard-seller-listings.scss',
    './dashboard-seller.scss',
  ],
})
export class DashboardPage implements OnInit {
  readonly session = inject(SessionService);
  readonly store = inject(WorkspaceStoreService);
  private readonly adminApi = inject(AdminApiService);
  private readonly financeApi = inject(FinanceApiService);
  private readonly marketApi = inject(MarketApiService);
  private readonly operationsApi = inject(OperationsApiService);
  private readonly sellerApi = inject(SellerApiService);

  readonly sellerApiAssets = signal<Asset[]>([]);
  readonly failedThumbnailUrls = signal(new Set<string>());
  readonly sellerApiAuctions = signal<Auction[]>([]);
  readonly sellerApiAvailabilities = signal<Availability[]>([]);
  readonly sellerApiOrders = signal<Order[]>([]);
  readonly sellerApiRentals = signal<RentalOrder[]>([]);
  readonly sellerLoading = signal(false);
  readonly sellerError = signal<string | null>(null);
  readonly adminApiSummary = signal<AdminDashboardSummary | null>(null);
  readonly adminApiAuctions = signal<Auction[]>([]);
  readonly adminApiNotifications = signal<Notification[]>([]);
  readonly adminLoading = signal(false);
  readonly adminError = signal<string | null>(null);
  readonly buyerApiOrders = signal<Order[]>([]);
  readonly buyerApiRentals = signal<RentalOrder[]>([]);
  readonly buyerApiRequests = signal<ServiceRequest[]>([]);
  readonly buyerApiWallet = signal<Wallet | null>(null);
  readonly buyerLoading = signal(false);
  readonly buyerError = signal<string | null>(null);

  readonly adminRecentAuctions = computed(() =>
    [...(this.session.mode() === 'demo' ? this.store.auctions() : this.adminApiAuctions())]
      .sort((left, right) =>
        (right.createdAt || right.startAt).localeCompare(left.createdAt || left.startAt),
      )
      .slice(0, 4),
  );
  readonly sellerAssets = computed(() =>
    this.session.mode() === 'demo'
      ? this.store.assets().filter((asset) => asset.ownerId === this.session.user().id)
      : this.sellerApiAssets(),
  );
  readonly sellerAuctions = computed(() =>
    (this.session.mode() === 'demo' ? this.store.auctions() : this.sellerApiAuctions()).filter(
      (auction) => auction.auctionType === 'REVERSE' && auction.status === 'OPEN',
    ),
  );
  readonly sellerAvailabilities = computed(() =>
    this.session.mode() === 'demo'
      ? this.store
          .availabilities()
          .filter((availability) =>
            this.sellerAssets().some((asset) => asset.id === availability.assetId),
          )
      : this.sellerApiAvailabilities(),
  );
  readonly sellerOrders = computed(() =>
    this.session.mode() === 'demo'
      ? this.store.ordersForUser(this.session.user())
      : this.sellerApiOrders(),
  );
  readonly sellerRentals = computed(() =>
    this.session.mode() === 'demo'
      ? this.store.rentalsForUser(this.session.user())
      : this.sellerApiRentals(),
  );
  readonly reverseAuctions = computed(() =>
    [...this.sellerAuctions()]
      .filter((auction) => Date.parse(auction.endAt) > Date.now())
      .sort((left, right) => Date.parse(left.endAt) - Date.parse(right.endAt))
      .slice(0, 3),
  );
  readonly recentAssets = computed(() =>
    [...this.sellerAssets()]
      .sort((left, right) => Date.parse(right.createdAt || '') - Date.parse(left.createdAt || ''))
      .slice(0, 7),
  );
  readonly sellerMetrics = computed(() => {
    const now = new Date();
    const userId = this.session.user().id;
    const actionRequired = [
      ...this.sellerOrders().map((order) => ({
        status: order.status,
        vendorId: order.vendorId,
        scheduledEndAt: order.bookingEndAt,
      })),
      ...this.sellerRentals().map((rental) => ({
        status: rental.status,
        vendorId: rental.vendorId,
        scheduledEndAt: rental.bookingEndAt,
      })),
    ].filter(
      (item) =>
        orderCompletionReadiness({
          ...item,
          currentUserId: userId,
          isAdmin: false,
          now,
        }).allowed,
    ).length;

    return {
      actionRequired,
      activeAssets: this.sellerAssets().filter((asset) => asset.status === 'ACTIVE').length,
      availableSlots: this.sellerAvailabilities().filter(
        (availability) =>
          availability.status === 'AVAILABLE' && Date.parse(availability.endAt) > now.getTime(),
      ).length,
      inProgress: [...this.sellerOrders(), ...this.sellerRentals()].filter((item) =>
        ['PENDING_PAYMENT', 'CONFIRMED'].includes(item.status),
      ).length,
      openOpportunities: this.sellerAuctions().filter(
        (auction) => Date.parse(auction.endAt) > now.getTime(),
      ).length,
    };
  });
  readonly adminMetrics = computed(() => {
    const summary = this.adminApiSummary();

    if (this.session.mode() === 'demo') {
      const metrics = this.store.metrics();
      return {
        pendingVerifications: metrics.pendingVerifications,
        pendingListings: metrics.pendingListings,
        runningAuctions: metrics.runningAuctions,
        unreadNotifications: metrics.unreadNotifications,
      };
    }

    if (!summary?.actionQueue) {
      return {
        pendingVerifications: 0,
        pendingListings: 0,
        runningAuctions: 0,
        unreadNotifications: 0,
      };
    }

    return {
      pendingVerifications: summary.actionQueue.pendingVerifications,
      pendingListings: summary.actionQueue.pendingAssetApprovals,
      runningAuctions: summary.actionQueue.openAuctions,
      unreadNotifications: this.adminApiNotifications().filter(
        (notification) => !notification.readAt,
      ).length,
    };
  });
  readonly buyerOrders = computed(() =>
    this.session.mode() === 'demo'
      ? this.store.ordersForUser(this.session.user())
      : this.buyerApiOrders(),
  );
  readonly buyerRentals = computed(() =>
    this.session.mode() === 'demo'
      ? this.store.rentalsForUser(this.session.user())
      : this.buyerApiRentals(),
  );
  readonly buyerRequests = computed(() =>
    this.session.mode() === 'demo'
      ? this.store.serviceRequests().filter((request) => request.buyerId === this.session.user().id)
      : this.buyerApiRequests(),
  );
  readonly buyerWallet = computed(() =>
    this.session.mode() === 'demo'
      ? this.store.wallets().find((wallet) => wallet.userId === this.session.user().id) || null
      : this.buyerApiWallet(),
  );
  readonly buyerMetrics = computed(() => {
    const transactions = [...this.buyerOrders(), ...this.buyerRentals()];

    return {
      activeRequests: this.buyerRequests().filter((request) =>
        ['OPEN', 'ON_AUCTION'].includes(request.status),
      ).length,
      inProgress: transactions.filter((transaction) => transaction.status === 'CONFIRMED').length,
      pendingPayments: transactions.filter(
        (transaction) => transaction.status === 'PENDING_PAYMENT',
      ).length,
      walletBalance: this.buyerWallet()?.balance || 0,
      walletCurrency: this.buyerWallet()?.currency || 'IDR',
    };
  });
  readonly buyerActivities = computed<BuyerActivity[]>(() =>
    [
      ...this.buyerOrders().map((order) => ({
        id: order.id,
        kind: 'AUCTION' as const,
        title: order.serviceRequest?.title || order.auction?.title || 'Pesanan hasil lelang balik',
        status: order.status,
        amount: order.amount,
        currency: order.currency,
        createdAt: order.createdAt,
        route: ['/orders/auctions', order.id],
      })),
      ...this.buyerRentals().map((rental) => ({
        id: rental.id,
        kind: 'RENTAL' as const,
        title: rental.asset?.name || 'Pesanan sewa langsung',
        status: rental.status,
        amount: rental.priceAmount,
        currency: rental.currency,
        createdAt: rental.createdAt,
        route: ['/orders/rentals', rental.id],
      })),
    ]
      .sort((left, right) => right.createdAt.localeCompare(left.createdAt))
      .slice(0, 3),
  );
  readonly buyerRecentRequests = computed(() =>
    [...this.buyerRequests()]
      .sort((left, right) =>
        (right.updatedAt || right.createdAt).localeCompare(left.updatedAt || left.createdAt),
      )
      .slice(0, 3),
  );
  readonly initials = computed(() =>
    this.session
      .user()
      .name.replace(/\(.*?\)/g, '')
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0].toUpperCase())
      .join(''),
  );
  // Greeting by the hour in Jakarta time.
  readonly greeting = computed(() => {
    const hour = Number(
      new Intl.DateTimeFormat('en-GB', {
        hour: 'numeric',
        hour12: false,
        timeZone: 'Asia/Jakarta',
      }).format(new Date()),
    );
    if (hour < 11) return 'Selamat pagi';
    if (hour < 15) return 'Selamat siang';
    if (hour < 18) return 'Selamat sore';
    return 'Selamat malam';
  });
  readonly firstName = computed(
    () => this.session.user().name.trim().split(/\s+/)[0] || 'Pengguna',
  );

  ngOnInit(): void {
    this.loadSellerDashboard();
    this.loadAdminDashboard();
    this.loadBuyerDashboard();
  }

  loadBuyerDashboard(): void {
    if (!this.session.hasRole('BUYER') || this.session.mode() === 'demo') return;

    this.buyerLoading.set(true);
    this.buyerError.set(null);
    forkJoin({
      orders: this.operationsApi.listMyOrders(),
      rentals: this.operationsApi.listMyRentals(),
      requests: this.marketApi.listMyServiceRequests(),
      wallet: this.financeApi.getWallet(),
    })
      .pipe(finalize(() => this.buyerLoading.set(false)))
      .subscribe({
        next: ({ orders, rentals, requests, wallet }) => {
          this.buyerApiOrders.set(orders.items);
          this.buyerApiRentals.set(rentals.items);
          this.buyerApiRequests.set(requests.items);
          this.buyerApiWallet.set(wallet);
        },
        error: (error) => {
          this.buyerError.set(
            error?.error?.message || 'Ringkasan Buyer belum dapat dimuat dari backend.',
          );
        },
      });
  }

  loadAdminDashboard(): void {
    if (!this.session.hasRole('ADMIN') || this.session.mode() === 'demo') return;

    this.adminLoading.set(true);
    this.adminError.set(null);
    forkJoin({
      summary: this.adminApi.getDashboardSummary(),
      auctions: this.adminApi.listAuctions(),
      notifications: this.adminApi.listNotifications(),
    })
      .pipe(finalize(() => this.adminLoading.set(false)))
      .subscribe({
        next: ({ summary, auctions, notifications }) => {
          this.adminApiSummary.set(summary);
          this.adminApiAuctions.set(auctions.items);
          this.adminApiNotifications.set(notifications.items);
        },
        error: (error) => {
          this.adminError.set(
            error?.error?.message || 'Ringkasan Administrator belum dapat dimuat dari backend.',
          );
        },
      });
  }

  loadSellerDashboard(): void {
    if (!this.session.hasRole('VENDOR') || this.session.mode() === 'demo') return;

    this.sellerLoading.set(true);
    this.sellerError.set(null);
    forkJoin({
      assets: this.sellerApi.listMyListings({ limit: 100 }),
      auctions: this.marketApi.listAuctions({ auctionType: 'REVERSE', status: 'OPEN' }),
      orders: this.operationsApi.listMyOrders(),
      rentals: this.operationsApi.listMyRentals(),
    })
      .pipe(
        switchMap((result) => {
          const activeAssets = result.assets.items.filter((asset) => asset.status === 'ACTIVE');
          if (!activeAssets.length) return of({ ...result, availabilities: [] as Availability[] });

          return forkJoin(
            activeAssets.map((asset) =>
              this.sellerApi.listAvailabilities(asset.id).pipe(
                map((page) => page.items),
                catchError(() => of([] as Availability[])),
              ),
            ),
          ).pipe(map((pages) => ({ ...result, availabilities: pages.flat() })));
        }),
        finalize(() => this.sellerLoading.set(false)),
      )
      .subscribe({
        next: ({ assets, auctions, orders, rentals, availabilities }) => {
          this.sellerApiAssets.set(assets.items);
          this.sellerApiAuctions.set(auctions.items);
          this.sellerApiOrders.set(orders.items);
          this.sellerApiRentals.set(rentals.items);
          this.sellerApiAvailabilities.set(availabilities);
        },
        error: (error) => {
          this.sellerError.set(
            error?.error?.message || 'Ringkasan Seller belum dapat dimuat dari backend.',
          );
        },
      });
  }

  auctionTypeLabel(type: string): string {
    return type === 'REVERSE' ? 'Lelang balik' : 'Lelang maju';
  }

  auctionStatusLabel(status: string): string {
    const labels: Record<string, string> = {
      DRAFT: 'Draft',
      SCHEDULED: 'Terjadwal',
      OPEN: 'Dibuka',
      CLOSED: 'Ditutup',
      CANCELLED: 'Dibatalkan',
      COMPLETED: 'Selesai',
    };

    return labels[status] || status;
  }

  listingThumbnail(asset: Asset): string | null {
    const url = listingThumbnailUrl(asset);
    return url && !this.failedThumbnailUrls().has(url) ? url : null;
  }

  markThumbnailBroken(asset: Asset): void {
    const url = listingThumbnailUrl(asset);
    if (url) this.failedThumbnailUrls.update((urls) => new Set([...urls, url]));
  }

  assetStatusLabel(status: string): string {
    const labels: Record<string, string> = {
      INVENTORY: 'Aset internal',
      DRAFT: 'Draft',
      PENDING_APPROVAL: 'Menunggu review',
      ACTIVE: 'Aktif',
      INACTIVE: 'Nonaktif',
      REJECTED: 'Ditolak',
      ARCHIVED: 'Diarsipkan',
    };

    return labels[status] || status;
  }

  currencyLabel(currency?: string | null): string {
    return currency === 'IDR' || !currency ? 'Rp' : currency;
  }

  transactionStatusLabel(status: BuyerActivity['status']): string {
    const labels: Record<BuyerActivity['status'], string> = {
      PENDING_PAYMENT: 'Menunggu pembayaran',
      CONFIRMED: 'Berjalan',
      CANCELLED: 'Dibatalkan',
      COMPLETED: 'Selesai',
    };

    return labels[status];
  }

  requestStatusLabel(status: ServiceRequest['status']): string {
    const labels: Record<ServiceRequest['status'], string> = {
      DRAFT: 'Draft',
      OPEN: 'Terbuka',
      ON_AUCTION: 'Menerima penawaran',
      CLOSED: 'Ditutup',
      CANCELLED: 'Dibatalkan',
    };

    return labels[status];
  }
}
