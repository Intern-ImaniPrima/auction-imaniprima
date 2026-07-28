import { DatePipe, DecimalPipe } from '@angular/common';
import { Component, OnInit, computed, inject, signal } from '@angular/core';
import {
  LucideActivity,
  LucideBan,
  LucideBellRing,
  LucideCheckCircle2,
  LucideCreditCard,
  LucideGavel,
  LucideRefreshCw,
  LucideShieldCheck,
  LucideXCircle,
  LucideWalletCards
} from '@lucide/angular';
import { Observable, forkJoin } from 'rxjs';

import { AdminApiService } from '../../core/admin-api.service';
import {
  Auction,
  Bid,
  Notification,
  Order,
  Payment,
  RentalOrder,
  ServiceRequest,
  VerificationRequest,
  WalletTransaction
} from '../../core/models';
import { SessionService } from '../../core/session.service';
import { WorkspaceStoreService } from '../../core/workspace-store.service';

type AdminSection = 'overview' | 'orders' | 'finance' | 'activity';

@Component({
  selector: 'app-admin-operations-page',
  imports: [
    DatePipe,
    DecimalPipe,
    LucideActivity,
    LucideBan,
    LucideBellRing,
    LucideCheckCircle2,
    LucideCreditCard,
    LucideGavel,
    LucideRefreshCw,
    LucideShieldCheck,
    LucideXCircle,
    LucideWalletCards
  ],
  templateUrl: './admin-operations-page.html',
  styleUrl: './admin-operations-page.scss'
})
export class AdminOperationsPage implements OnInit {
  private readonly adminApi = inject(AdminApiService);
  readonly session = inject(SessionService);
  readonly store = inject(WorkspaceStoreService);

  readonly activeSection = signal<AdminSection>('overview');
  readonly loading = signal(false);
  readonly actionBusy = signal<string | null>(null);
  readonly notice = signal<string | null>(null);
  readonly error = signal<string | null>(null);

  readonly auctions = signal<Auction[]>([]);
  readonly bids = signal<Bid[]>([]);
  readonly orders = signal<Order[]>([]);
  readonly rentals = signal<RentalOrder[]>([]);
  readonly payments = signal<Payment[]>([]);
  readonly serviceRequests = signal<ServiceRequest[]>([]);
  readonly verifications = signal<VerificationRequest[]>([]);
  readonly walletTransactions = signal<WalletTransaction[]>([]);
  readonly notifications = signal<Notification[]>([]);

  readonly isAdmin = computed(() => this.session.user().roles.includes('ADMIN'));
  readonly pendingFulfillment = computed(
    () =>
      this.orders().filter((order) => order.status === 'PENDING_PAYMENT' || order.status === 'CONFIRMED').length +
      this.rentals().filter((rental) => rental.status === 'PENDING_PAYMENT' || rental.status === 'CONFIRMED').length
  );
  readonly successfulPaymentAmount = computed(() =>
    this.payments()
      .filter((payment) => payment.status === 'SUCCEEDED')
      .reduce((total, payment) => total + payment.amount, 0)
  );
  readonly topUpAmount = computed(() =>
    this.walletTransactions()
      .filter((transaction) => transaction.type === 'TOP_UP' && transaction.status === 'SUCCEEDED')
      .reduce((total, transaction) => total + transaction.amount, 0)
  );
  readonly unreadNotifications = computed(() => this.notifications().filter((notification) => !notification.readAt).length);
  readonly pendingVerifications = computed(() => this.verifications().filter((verification) => verification.status === 'PENDING').length);
  readonly openAuctions = computed(() => this.auctions().filter((auction) => auction.status === 'OPEN' || auction.status === 'SCHEDULED').length);
  readonly openServiceRequests = computed(() =>
    this.serviceRequests().filter((request) => request.status === 'OPEN' || request.status === 'ON_AUCTION').length
  );
  readonly recentNotifications = computed(() => this.notifications().slice(0, 8));
  readonly recentWalletTransactions = computed(() => this.walletTransactions().slice(0, 8));
  readonly recentBids = computed(() => this.bids().slice(0, 8));

  ngOnInit(): void {
    this.load();
  }

  load(successMessage = 'Admin operations data refreshed.'): void {
    this.notice.set(null);
    this.error.set(null);

    if (!this.isAdmin()) {
      this.loadDemoWhenAvailable();
      this.error.set('Admin role is required for API operations dashboard.');
      return;
    }

    if (this.session.mode() === 'demo') {
      this.loadDemoWhenAvailable();
      return;
    }

    this.loading.set(true);
    forkJoin({
      auctions: this.adminApi.listAuctions(),
      bids: this.adminApi.listBids(),
      orders: this.adminApi.listOrders(),
      rentals: this.adminApi.listRentals(),
      payments: this.adminApi.listPayments(),
      serviceRequests: this.adminApi.listServiceRequests(),
      verifications: this.adminApi.listVerifications(),
      walletTransactions: this.adminApi.listWalletTransactions(),
      notifications: this.adminApi.listNotifications()
    }).subscribe({
      next: (result) => {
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
        this.error.set('Admin operations data could not be loaded from API.');
        this.loading.set(false);
      }
    });
  }

  setSection(section: AdminSection): void {
    this.activeSection.set(section);
  }

  statusClass(status: string): string {
    if (['ACTIVE', 'OPEN', 'SCHEDULED', 'CONFIRMED', 'COMPLETED', 'SUCCEEDED', 'APPROVED', 'WINNING'].includes(status)) {
      return 'ok';
    }

    if (['CANCELLED', 'FAILED', 'REJECTED', 'WITHDRAWN'].includes(status)) {
      return 'stop';
    }

    return 'wait';
  }

  displayUser(id: string, name?: string | null): string {
    return name || id;
  }

  isBusy(actionKey: string): boolean {
    return this.actionBusy() !== null || this.loading() || this.actionBusy() === actionKey;
  }

  canReviewVerification(verification: VerificationRequest): boolean {
    return verification.status === 'PENDING';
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

  reviewVerification(verification: VerificationRequest, decision: 'APPROVE' | 'REJECT'): void {
    const actionKey = `verification-${decision}-${verification.id}`;
    const note = decision === 'APPROVE' ? 'Dokumen valid untuk operasional platform.' : 'Dokumen belum memenuhi kebutuhan verifikasi.';

    this.runAction({
      actionKey,
      successMessage: `Verification ${verification.id} ${decision === 'APPROVE' ? 'approved' : 'rejected'}.`,
      failureMessage: 'Verification review could not be processed.',
      demoAction: () => {
        if (decision === 'APPROVE') {
          this.store.approveVerification(verification.id);
          return true;
        }

        this.store.rejectVerification(verification.id);
        return true;
      },
      apiAction: () => this.adminApi.reviewVerification(verification.id, decision, note)
    });
  }

  closeAuction(auction: Auction): void {
    this.runAction({
      actionKey: `auction-close-${auction.id}`,
      successMessage: `Auction ${auction.id} closed.`,
      failureMessage: 'Auction could not be closed.',
      demoAction: () => {
        this.store.closeAuction(auction.id);
        return true;
      },
      apiAction: () => this.adminApi.closeAuction(auction.id)
    });
  }

  cancelOrder(order: Order): void {
    this.runAction({
      actionKey: `order-cancel-${order.id}`,
      successMessage: `Auction order ${order.id} cancelled.`,
      failureMessage: 'Auction order could not be cancelled.',
      demoAction: () => this.store.cancelAuctionOrder(this.session.user(), order.id),
      apiAction: () => this.adminApi.cancelOrder(order.id)
    });
  }

  completeOrder(order: Order): void {
    this.runAction({
      actionKey: `order-complete-${order.id}`,
      successMessage: `Auction order ${order.id} completed.`,
      failureMessage: 'Auction order could not be completed.',
      demoAction: () => this.store.completeAuctionOrder(this.session.user(), order.id),
      apiAction: () => this.adminApi.completeOrder(order.id)
    });
  }

  cancelRental(rental: RentalOrder): void {
    this.runAction({
      actionKey: `rental-cancel-${rental.id}`,
      successMessage: `Direct rental ${rental.id} cancelled.`,
      failureMessage: 'Direct rental could not be cancelled.',
      demoAction: () => this.store.cancelRental(rental.id),
      apiAction: () => this.adminApi.cancelRental(rental.id)
    });
  }

  completeRental(rental: RentalOrder): void {
    this.runAction({
      actionKey: `rental-complete-${rental.id}`,
      successMessage: `Direct rental ${rental.id} completed.`,
      failureMessage: 'Direct rental could not be completed.',
      demoAction: () => this.store.completeRentalOrder(this.session.user(), rental.id),
      apiAction: () => this.adminApi.completeRental(rental.id)
    });
  }

  private loadDemoWhenAvailable(): void {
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
      this.error.set('Admin role is required for this action.');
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
      }
    });
  }
}
