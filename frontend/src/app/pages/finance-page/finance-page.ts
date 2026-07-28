import { DatePipe, DecimalPipe } from '@angular/common';
import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute } from '@angular/router';
import {
  LucideBanknoteArrowUp,
  LucideCreditCard,
  LucideEye,
  LucideReceiptText,
  LucideRefreshCw,
  LucideWalletCards,
  LucideX
} from '@lucide/angular';
import { forkJoin, map } from 'rxjs';

import { FinanceApiService } from '../../core/finance-api.service';
import {
  Availability,
  AvailabilityAsset,
  Order,
  Payment,
  PaymentTargetType,
  RentalOrder,
  Wallet,
  WalletTransaction
} from '../../core/models';
import { SessionService } from '../../core/session.service';
import { WorkspaceStoreService } from '../../core/workspace-store.service';

interface PaymentReview {
  targetType: PaymentTargetType;
  targetId: string;
  title: string;
  subtitle: string;
  status: string;
  amount: number;
  currency: string;
  assetName: string;
  vendorLabel: string;
  scheduleLabel: string;
  referenceLabel: string;
  source: Order | RentalOrder;
}

interface LoadOptions {
  autoOpenTarget?: boolean;
  successMessage?: string;
}

@Component({
  selector: 'app-finance-page',
  imports: [
    DatePipe,
    DecimalPipe,
    ReactiveFormsModule,
    LucideBanknoteArrowUp,
    LucideCreditCard,
    LucideEye,
    LucideReceiptText,
    LucideRefreshCw,
    LucideWalletCards,
    LucideX
  ],
  templateUrl: './finance-page.html',
  styleUrl: './finance-page.scss'
})
export class FinancePage implements OnInit {
  private readonly fb = inject(FormBuilder);
  private readonly financeApi = inject(FinanceApiService);
  private readonly route = inject(ActivatedRoute);
  readonly session = inject(SessionService);
  readonly store = inject(WorkspaceStoreService);

  readonly wallet = signal<Wallet | null>(null);
  readonly orders = signal<Order[]>([]);
  readonly rentals = signal<RentalOrder[]>([]);
  readonly payments = signal<Payment[]>([]);
  readonly transactions = signal<WalletTransaction[]>([]);
  readonly selectedPayable = signal<PaymentReview | null>(null);
  readonly loading = signal(false);
  readonly actionBusy = signal(false);
  readonly notice = signal<string | null>(null);
  readonly error = signal<string | null>(null);
  readonly highlightedTarget = toSignal(
    this.route.queryParamMap.pipe(
      map((params) => {
        const targetType = params.get('targetType');
        const targetId = params.get('targetId');

        if ((targetType === 'AUCTION_ORDER' || targetType === 'RENTAL_ORDER') && targetId) {
          return {
            targetType: targetType as PaymentTargetType,
            targetId
          };
        }

        return null;
      })
    ),
    { initialValue: null }
  );

  readonly topUpForm = this.fb.nonNullable.group({
    amount: [1000000, [Validators.required, Validators.min(1)]],
    currency: ['IDR', [Validators.required, Validators.minLength(3), Validators.maxLength(3)]],
    description: ['Simulated wallet top up']
  });

  readonly pendingAuctionOrders = computed(() =>
    this.moveHighlightedFirst(
      this.orders().filter((order) => order.status === 'PENDING_PAYMENT' && order.buyerId === this.session.user().id),
      'AUCTION_ORDER'
    )
  );
  readonly pendingRentals = computed(() =>
    this.moveHighlightedFirst(
      this.rentals().filter((rental) => rental.status === 'PENDING_PAYMENT' && rental.buyerId === this.session.user().id),
      'RENTAL_ORDER'
    )
  );
  readonly totalPendingAmount = computed(
    () =>
      this.pendingAuctionOrders().reduce((total, order) => total + order.amount, 0) +
      this.pendingRentals().reduce((total, rental) => total + rental.priceAmount, 0)
  );
  readonly confirmedPayments = computed(() => this.payments().filter((payment) => payment.status === 'SUCCEEDED').length);
  readonly selectedBalanceAfter = computed(() => {
    const wallet = this.wallet();
    const payable = this.selectedPayable();

    if (!wallet || !payable || wallet.currency !== payable.currency) {
      return null;
    }

    return wallet.balance - payable.amount;
  });
  readonly selectedShortfall = computed(() => {
    const balanceAfter = this.selectedBalanceAfter();

    if (balanceAfter === null || balanceAfter >= 0) {
      return 0;
    }

    return Math.abs(balanceAfter);
  });
  readonly canPaySelected = computed(() => {
    const payable = this.selectedPayable();
    const wallet = this.wallet();

    return Boolean(payable && wallet && wallet.currency === payable.currency && wallet.balance >= payable.amount);
  });
  readonly highlightedTargetLabel = computed(() => {
    const target = this.highlightedTarget();

    if (!target) {
      return null;
    }

    if (target.targetType === 'AUCTION_ORDER') {
      const order = this.orders().find((item) => item.id === target.targetId);
      return order ? `Auction order ${order.id}` : `Auction order ${target.targetId}`;
    }

    const rental = this.rentals().find((item) => item.id === target.targetId);
    return rental ? `Rental order ${rental.id}` : `Rental order ${target.targetId}`;
  });

  ngOnInit(): void {
    this.load();
  }

  load(options: LoadOptions = {}): void {
    this.notice.set(null);
    this.error.set(null);

    if (this.session.mode() === 'demo') {
      this.loadDemoData(options.autoOpenTarget ?? true);
      if (options.successMessage) {
        this.notice.set(options.successMessage);
      }
      return;
    }

    this.loading.set(true);
    forkJoin({
      wallet: this.financeApi.getWallet(),
      orders: this.financeApi.listMyOrders(),
      rentals: this.financeApi.listMyRentals(),
      payments: this.financeApi.listMyPayments(),
      transactions: this.financeApi.listWalletTransactions()
    }).subscribe({
      next: ({ wallet, orders, rentals, payments, transactions }) => {
        this.wallet.set(wallet);
        this.orders.set(orders.items);
        this.rentals.set(rentals.items);
        this.payments.set(payments.items);
        this.transactions.set(transactions.items);
        if (options.autoOpenTarget ?? true) {
          this.openHighlightedPayable();
        }
        if (options.successMessage) {
          this.notice.set(options.successMessage);
        }
        this.loading.set(false);
      },
      error: () => {
        this.error.set('Finance data could not be loaded from API.');
        this.loading.set(false);
      }
    });
  }

  topUp(): void {
    if (this.topUpForm.invalid) {
      return;
    }

    const value = this.topUpForm.getRawValue();
    const currency = value.currency.toUpperCase();

    if (this.session.mode() === 'demo') {
      this.demoTopUp(value.amount, currency, value.description);
      return;
    }

    this.actionBusy.set(true);
    this.notice.set(null);
    this.error.set(null);
    this.financeApi.topUp(value.amount, currency, value.description).subscribe({
      next: (wallet) => {
        this.wallet.set(wallet);
        this.actionBusy.set(false);
        this.load({
          successMessage: 'Wallet top up completed.',
          autoOpenTarget: true
        });
      },
      error: () => {
        this.error.set('Wallet top up failed.');
        this.actionBusy.set(false);
      }
    });
  }

  payAuctionOrder(order: Order): void {
    if (this.session.mode() === 'demo') {
      const success = this.runDemoAction(
        () => this.store.payAuctionOrder(this.session.user(), order.id),
        'Demo auction payment completed.',
        { autoOpenTarget: false }
      );
      if (success) {
        this.selectedPayable.set(null);
      }
      return;
    }

    this.pay('AUCTION_ORDER', order.id);
  }

  payRentalOrder(rental: RentalOrder): void {
    if (this.session.mode() === 'demo') {
      const success = this.runDemoAction(
        () => this.store.payRentalOrder(this.session.user(), rental.id),
        'Demo rental payment completed.',
        { autoOpenTarget: false }
      );
      if (success) {
        this.selectedPayable.set(null);
      }
      return;
    }

    this.pay('RENTAL_ORDER', rental.id);
  }

  statusClass(status: string): string {
    if (status === 'CONFIRMED' || status === 'COMPLETED' || status === 'SUCCEEDED') {
      return 'ok';
    }

    if (status === 'CANCELLED' || status === 'FAILED') {
      return 'stop';
    }

    return 'wait';
  }

  isHighlighted(targetType: PaymentTargetType, targetId?: string | null): boolean {
    const target = this.highlightedTarget();

    return Boolean(target && targetId && target.targetType === targetType && target.targetId === targetId);
  }

  isPaymentHighlighted(payment: Payment): boolean {
    return this.isHighlighted(payment.targetType, payment.orderId || payment.rentalOrderId);
  }

  openAuctionReview(order: Order): void {
    this.selectedPayable.set({
      targetType: 'AUCTION_ORDER',
      targetId: order.id,
      title: 'Auction Order',
      subtitle: order.orderType,
      status: order.status,
      amount: order.amount,
      currency: order.currency,
      assetName: this.assetName(order.assetId, order.asset),
      vendorLabel: order.vendor?.name || order.vendorId,
      scheduleLabel: this.scheduleLabel(order.availability, order.auction?.startAt, order.auction?.endAt),
      referenceLabel: order.auction?.title || order.id,
      source: order
    });
  }

  openRentalReview(rental: RentalOrder): void {
    this.selectedPayable.set({
      targetType: 'RENTAL_ORDER',
      targetId: rental.id,
      title: 'Direct Rental',
      subtitle: 'RENTAL_ORDER',
      status: rental.status,
      amount: rental.priceAmount,
      currency: rental.currency,
      assetName: this.assetName(rental.assetId, rental.asset),
      vendorLabel: rental.vendor?.name || rental.asset?.owner?.name || rental.vendorId,
      scheduleLabel: this.scheduleLabel(rental.availability),
      referenceLabel: rental.notes || rental.id,
      source: rental
    });
  }

  closeReview(): void {
    this.selectedPayable.set(null);
  }

  paySelected(): void {
    const payable = this.selectedPayable();

    if (!payable) {
      return;
    }

    if (payable.targetType === 'AUCTION_ORDER') {
      this.payAuctionOrder(payable.source as Order);
      return;
    }

    this.payRentalOrder(payable.source as RentalOrder);
  }

  prepareShortfallTopUp(): void {
    const payable = this.selectedPayable();
    const shortfall = this.selectedShortfall();

    if (!payable || shortfall <= 0) {
      return;
    }

    this.topUpForm.patchValue({
      amount: shortfall,
      currency: payable.currency,
      description: `Top up for ${payable.targetType} ${payable.targetId}`
    });
    this.closeReview();
    this.notice.set('Top up amount prepared for the selected payment target.');
  }

  private pay(targetType: PaymentTargetType, targetId: string): void {
    this.actionBusy.set(true);
    this.notice.set(null);
    this.error.set(null);
    this.financeApi.pay(targetType, targetId).subscribe({
      next: () => {
        this.selectedPayable.set(null);
        this.actionBusy.set(false);
        this.load({
          successMessage: 'Payment completed from wallet balance.',
          autoOpenTarget: false
        });
      },
      error: () => {
        this.error.set('Payment failed. Check wallet balance and target status.');
        this.actionBusy.set(false);
      }
    });
  }

  private loadDemoData(autoOpenTarget = true): void {
    const user = this.session.user();

    this.wallet.set(this.store.ensureWallet(user));
    this.orders.set(this.store.ordersForUser(user));
    this.rentals.set(this.store.rentalsForUser(user));
    this.payments.set(this.store.paymentsForUser(user));
    this.transactions.set(this.store.walletTransactionsForUser(user));

    if (autoOpenTarget) {
      this.openHighlightedPayable();
    }
  }

  private demoTopUp(amount: number, currency: string, description: string): void {
    this.runDemoAction(
      () =>
        this.store.topUpWallet(this.session.user(), {
          amount,
          currency,
          description
        }),
      'Demo wallet top up completed.',
      { autoOpenTarget: true }
    );
  }

  private runDemoAction(action: () => unknown, successMessage: string, options: LoadOptions = {}): boolean {
    try {
      this.notice.set(null);
      this.error.set(null);
      action();
      this.loadDemoData(options.autoOpenTarget ?? true);
      this.notice.set(successMessage);
      return true;
    } catch (error) {
      this.error.set(error instanceof Error ? error.message : 'Demo action failed.');
      return false;
    }
  }

  private moveHighlightedFirst<T extends { id: string }>(items: T[], targetType: PaymentTargetType): T[] {
    const target = this.highlightedTarget();

    if (!target || target.targetType !== targetType) {
      return items;
    }

    return [...items].sort((left, right) => {
      if (left.id === target.targetId) return -1;
      if (right.id === target.targetId) return 1;
      return 0;
    });
  }

  private openHighlightedPayable(): void {
    const target = this.highlightedTarget();

    if (!target) {
      return;
    }

    const selected = this.selectedPayable();
    if (selected?.targetType === target.targetType && selected.targetId === target.targetId) {
      return;
    }

    if (target.targetType === 'AUCTION_ORDER') {
      const order = this.pendingAuctionOrders().find((item) => item.id === target.targetId);
      if (order) {
        this.openAuctionReview(order);
      }
      return;
    }

    const rental = this.pendingRentals().find((item) => item.id === target.targetId);
    if (rental) {
      this.openRentalReview(rental);
    }
  }

  private assetName(assetId?: string | null, asset?: AvailabilityAsset | null): string {
    if (asset?.name) {
      return asset.name;
    }

    if (!assetId) {
      return '-';
    }

    return this.store.assets().find((item) => item.id === assetId)?.name || assetId;
  }

  private scheduleLabel(availability?: Availability | null, fallbackStart?: string | null, fallbackEnd?: string | null): string {
    const start = availability?.startAt || fallbackStart;
    const end = availability?.endAt || fallbackEnd;

    if (!start || !end) {
      return '-';
    }

    return `${new Date(start).toLocaleString('id-ID')} - ${new Date(end).toLocaleString('id-ID')}`;
  }
}
