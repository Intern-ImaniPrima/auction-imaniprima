import { DatePipe, DecimalPipe } from '@angular/common';
import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import {
  LucideBan,
  LucideCheckCircle2,
  LucideClipboardList,
  LucideCreditCard,
  LucideRefreshCw,
} from '@lucide/angular';
import { forkJoin } from 'rxjs';

import { OperationsApiService } from '../../core/operations-api.service';
import { Order, RentalOrder } from '../../core/models';
import { SessionService } from '../../core/session.service';
import { WorkspaceStoreService } from '../../core/workspace-store.service';
import {
  AdminOrderActionConfirmation,
  AdminOrderActionDialog,
} from '../../shared/admin-order-action-dialog/admin-order-action-dialog';

type WorkStatus = 'PENDING_PAYMENT' | 'CONFIRMED' | 'CANCELLED' | 'COMPLETED';
type CompletionTarget =
  | { kind: 'AUCTION'; order: Order; subject: string }
  | { kind: 'RENTAL'; rental: RentalOrder; subject: string };

@Component({
  selector: 'app-orders-page',
  imports: [
    DatePipe,
    DecimalPipe,
    RouterLink,
    LucideBan,
    LucideCheckCircle2,
    LucideClipboardList,
    LucideCreditCard,
    LucideRefreshCw,
    AdminOrderActionDialog,
  ],
  templateUrl: './orders-page.html',
  styleUrl: './orders-page.scss',
})
export class OrdersPage implements OnInit {
  private readonly operationsApi = inject(OperationsApiService);
  readonly session = inject(SessionService);
  readonly store = inject(WorkspaceStoreService);

  readonly apiOrders = signal<Order[]>([]);
  readonly apiRentals = signal<RentalOrder[]>([]);
  readonly loading = signal(false);
  readonly actionBusy = signal(false);
  readonly notice = signal<string | null>(null);
  readonly error = signal<string | null>(null);
  readonly completionTarget = signal<CompletionTarget | null>(null);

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
  readonly allItems = computed(() => [...this.orders(), ...this.rentals()]);
  readonly pendingPayment = computed(() => this.countByStatus('PENDING_PAYMENT'));
  readonly confirmed = computed(() => this.countByStatus('CONFIRMED'));
  readonly completed = computed(() => this.countByStatus('COMPLETED'));
  readonly cancelled = computed(() => this.countByStatus('CANCELLED'));

  ngOnInit(): void {
    this.load();
  }

  load(): void {
    this.notice.set(null);
    this.error.set(null);

    if (this.session.mode() === 'demo') {
      return;
    }

    this.loading.set(true);
    forkJoin({
      orders: this.operationsApi.listMyOrders(),
      rentals: this.operationsApi.listMyRentals(),
    }).subscribe({
      next: ({ orders, rentals }) => {
        this.apiOrders.set(orders.items);
        this.apiRentals.set(rentals.items);
        this.loading.set(false);
      },
      error: () => {
        this.error.set('Order data could not be loaded from API.');
        this.loading.set(false);
      },
    });
  }

  cancelOrder(order: Order): void {
    this.runOrderAction(
      () => this.store.cancelAuctionOrder(this.session.user(), order.id),
      () =>
        this.operationsApi
          .cancelOrder(order.id)
          .subscribe(this.apiOrderHandler('Auction order cancelled.')),
      'Demo auction order cancelled.',
      'Auction order cancellation failed.',
    );
  }

  openOrderCompletion(order: Order): void {
    if (!this.canCompleteOrder(order) || this.actionBusy()) return;

    this.completionTarget.set({
      kind: 'AUCTION',
      order,
      subject: this.orderSource(order),
    });
  }

  openRentalCompletion(rental: RentalOrder): void {
    if (!this.canCompleteRental(rental) || this.actionBusy()) return;

    this.completionTarget.set({
      kind: 'RENTAL',
      rental,
      subject: this.rentalSource(rental),
    });
  }

  dismissCompletion(): void {
    if (!this.actionBusy()) this.completionTarget.set(null);
  }

  confirmCompletion(confirmation: AdminOrderActionConfirmation): void {
    const target = this.completionTarget();
    const completionNote = confirmation.completionNote;
    if (!target || confirmation.action !== 'COMPLETE' || !completionNote) return;

    this.completionTarget.set(null);
    if (target.kind === 'AUCTION') {
      this.completeOrder(target.order, completionNote);
      return;
    }

    this.completeRental(target.rental, completionNote);
  }

  private completeOrder(order: Order, completionNote: string): void {
    this.runOrderAction(
      () => this.store.completeAuctionOrder(this.session.user(), order.id, completionNote),
      () =>
        this.operationsApi
          .completeOrder(order.id, completionNote)
          .subscribe(this.apiOrderHandler('Auction order completed.')),
      'Demo auction order completed.',
      'Auction order completion failed.',
    );
  }

  cancelRental(rental: RentalOrder): void {
    this.runOrderAction(
      () => this.store.cancelRental(rental.id),
      () =>
        this.operationsApi
          .cancelRental(rental.id)
          .subscribe(this.apiRentalHandler('Rental cancelled.')),
      'Demo rental cancelled.',
      'Rental cancellation failed.',
    );
  }

  private completeRental(rental: RentalOrder, completionNote: string): void {
    this.runOrderAction(
      () => this.store.completeRentalOrder(this.session.user(), rental.id, completionNote),
      () =>
        this.operationsApi
          .completeRental(rental.id, completionNote)
          .subscribe(this.apiRentalHandler('Rental completed.')),
      'Demo rental completed.',
      'Rental completion failed.',
    );
  }

  canPayBuyer(buyerId: string, status: string): boolean {
    return status === 'PENDING_PAYMENT' && buyerId === this.session.user().id;
  }

  canCompleteOrder(order: Order): boolean {
    return (
      order.status === 'CONFIRMED' &&
      (order.vendorId === this.session.user().id || this.session.hasRole('ADMIN'))
    );
  }

  canCompleteRental(rental: RentalOrder): boolean {
    return (
      rental.status === 'CONFIRMED' &&
      (rental.vendorId === this.session.user().id || this.session.hasRole('ADMIN'))
    );
  }

  roleLabel(buyerId: string, vendorId: string): string {
    if (buyerId === this.session.user().id) return 'Buyer';
    if (vendorId === this.session.user().id) return 'Vendor';
    return 'Admin';
  }

  statusClass(status: string): string {
    if (status === 'CONFIRMED' || status === 'COMPLETED') {
      return 'ok';
    }

    if (status === 'CANCELLED') {
      return 'stop';
    }

    return 'wait';
  }

  orderSource(order: Order): string {
    return order.auction?.title || order.asset?.name || order.serviceRequestId || order.auctionId;
  }

  rentalSource(rental: RentalOrder): string {
    return rental.asset?.name || rental.assetId;
  }

  private countByStatus(status: WorkStatus): number {
    return this.allItems().filter((item) => item.status === status).length;
  }

  private runOrderAction(
    demoAction: () => boolean,
    apiAction: () => void,
    demoMessage: string,
    failureMessage: string,
  ): void {
    this.notice.set(null);
    this.error.set(null);

    if (this.session.mode() === 'demo') {
      if (!demoAction()) {
        this.error.set(failureMessage);
        return;
      }

      this.notice.set(demoMessage);
      return;
    }

    this.actionBusy.set(true);
    apiAction();
  }

  private apiOrderHandler(message: string) {
    return {
      next: (order: Order) => {
        this.apiOrders.update((items) =>
          items.map((item) => (item.id === order.id ? order : item)),
        );
        this.notice.set(message);
        this.actionBusy.set(false);
      },
      error: () => {
        this.error.set(
          message.replace('.', '').toLowerCase().includes('complete')
            ? 'Auction order completion failed.'
            : 'Auction order cancellation failed.',
        );
        this.actionBusy.set(false);
      },
    };
  }

  private apiRentalHandler(message: string) {
    return {
      next: (rental: RentalOrder) => {
        this.apiRentals.update((items) =>
          items.map((item) => (item.id === rental.id ? rental : item)),
        );
        this.notice.set(message);
        this.actionBusy.set(false);
      },
      error: () => {
        this.error.set(
          message.replace('.', '').toLowerCase().includes('complete')
            ? 'Rental completion failed.'
            : 'Rental cancellation failed.',
        );
        this.actionBusy.set(false);
      },
    };
  }
}
