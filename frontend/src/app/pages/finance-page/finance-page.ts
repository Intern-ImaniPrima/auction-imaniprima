import { PageNavigation } from '../../shared/page-navigation/page-navigation';
import { TopUpForm, TopUpSubmission } from '../../shared/top-up-form/top-up-form';
import { AppModal } from '../../shared/modal/modal';
import { AppFeedback } from '../../shared/feedback/feedback';
import { DatePipe } from '@angular/common';
import { BookingRangePipe } from '../../shared/booking-range.pipe';
import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';
import { AppIcon } from '../../shared/icon/icon';
import { Observable, catchError, forkJoin, map, of } from 'rxjs';

import { FinanceApiService } from '../../core/finance-api.service';
import { shortReference } from '../../core/order-display';
import { RetryIntent } from '../../core/retry-intent';
import {
  Availability,
  AvailabilityAsset,
  Order,
  PageResult,
  Payment,
  PaymentSimulationMode,
  PaymentTargetType,
  RentalOrder,
  Wallet,
  WalletTransaction,
} from '../../core/models';
import { SessionService } from '../../core/session.service';
import { MoneyPipe } from '../../shared/money.pipe';
import { Spinner } from '../../shared/spinner/spinner';
import { addMoney, rentalAmountDue, subtractMoney } from '../../core/money';
import { reportNavigationFailure } from '../../core/navigation-result';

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

const bookingRange = new BookingRangePipe();

@Component({
  selector: 'app-finance-page',
  imports: [
    PageNavigation,
    AppFeedback,
    AppModal,
    MoneyPipe,
    DatePipe,
    AppIcon,
    TopUpForm,
    Spinner,
  ],
  templateUrl: './finance-page.html',
  styleUrls: ['./finance-page.scss', './finance-mobile.scss'],
})
export class FinancePage implements OnInit {
  private readonly topUpIntent = new RetryIntent();
  private readonly financeApi = inject(FinanceApiService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  readonly rentalAmountDue = rentalAmountDue;
  auctionAmountDue(order: Order): number {
    return addMoney(order.amount, order.depositAmount || 0);
  }
  readonly session = inject(SessionService);

  readonly wallet = signal<Wallet | null>(null);
  readonly paymentMode = signal<PaymentSimulationMode>('WALLET');
  readonly isMarkAsPaidMode = computed(() => this.paymentMode() === 'MARK_AS_PAID');
  readonly orders = signal<Order[]>([]);
  readonly rentals = signal<RentalOrder[]>([]);
  readonly payments = signal<Payment[]>([]);
  readonly transactions = signal<WalletTransaction[]>([]);
  readonly paymentPage = signal(1);
  readonly paymentPages = signal(1);
  readonly transactionPage = signal(1);
  readonly transactionPages = signal(1);
  readonly historyBusy = signal(false);
  readonly confirmedPayments = signal(0);
  readonly selectedPayable = signal<PaymentReview | null>(null);
  readonly topUpAmountDue = signal(0);
  readonly topUpDescription = signal('Isi saldo wallet');
  readonly loading = signal(false);
  readonly loadFailed = signal(false);
  readonly actionBusy = signal(false);
  readonly historyView = signal<'PAYMENTS' | 'WALLET'>('PAYMENTS');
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
            targetId,
          };
        }

        return null;
      }),
    ),
    { initialValue: null },
  );

  readonly pendingAuctionOrders = computed(() =>
    this.moveHighlightedFirst(
      this.orders().filter(
        (order) => order.status === 'PENDING_PAYMENT' && order.buyerId === this.session.user().id,
      ),
      'AUCTION_ORDER',
    ),
  );
  readonly pendingRentals = computed(() =>
    this.moveHighlightedFirst(
      this.rentals().filter(
        (rental) =>
          rental.status === 'PENDING_PAYMENT' && rental.buyerId === this.session.user().id,
      ),
      'RENTAL_ORDER',
    ),
  );
  readonly totalPendingAmount = computed(() =>
    addMoney(
      this.pendingAuctionOrders().reduce(
        (total, order) => addMoney(total, this.auctionAmountDue(order)),
        0,
      ),
      this.pendingRentals().reduce((total, rental) => addMoney(total, rentalAmountDue(rental)), 0),
    ),
  );
  readonly selectedBalanceAfter = computed(() => {
    const wallet = this.wallet();
    const payable = this.selectedPayable();

    if (!wallet || !payable || wallet.currency !== payable.currency) {
      return null;
    }

    return subtractMoney(wallet.balance, payable.amount);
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

    return Boolean(
      payable && wallet && wallet.currency === payable.currency && wallet.balance >= payable.amount,
    );
  });
  readonly highlightedTargetLabel = computed(() => {
    const target = this.highlightedTarget();

    if (!target) {
      return null;
    }

    if (target.targetType === 'AUCTION_ORDER') {
      const order = this.orders().find((item) => item.id === target.targetId);
      return order
        ? `Pesanan lelang #${shortReference(order.id)}`
        : `Pesanan lelang #${shortReference(target.targetId)}`;
    }

    const rental = this.rentals().find((item) => item.id === target.targetId);
    return rental
      ? `Pesanan sewa #${shortReference(rental.id)}`
      : `Pesanan sewa #${shortReference(target.targetId)}`;
  });

  ngOnInit(): void {
    this.load();
  }

  load(options: LoadOptions = {}): void {
    this.notice.set(null);
    this.error.set(null);
    this.loadFailed.set(false);

    this.loading.set(true);
    const policy$ = (this.financeApi.getBookingPolicy?.() ?? of(null)).pipe(
      catchError(() => of(null)),
    );
    forkJoin({
      wallet: this.financeApi.getWallet(),
      orders: this.financeApi.listMyOrders(),
      rentals: this.financeApi.listMyRentals(),
      payments: this.financeApi.listMyPayments(this.paymentPage()),
      transactions: this.financeApi.listWalletTransactions(this.transactionPage()),
      confirmed: this.financeApi.listMyPayments(1, 'SUCCEEDED'),
      policy: policy$,
    }).subscribe({
      next: ({ wallet, orders, rentals, payments, transactions, confirmed, policy }) => {
        if (policy?.paymentSimulationMode) {
          this.paymentMode.set(policy.paymentSimulationMode);
        }
        this.wallet.set(wallet);
        this.orders.set(orders.items);
        this.rentals.set(rentals.items);
        this.payments.set(payments.items);
        this.transactions.set(transactions.items);
        this.paymentPages.set(Math.max(1, payments.meta.totalPages));
        this.transactionPages.set(Math.max(1, transactions.meta.totalPages));
        this.confirmedPayments.set(confirmed.meta.total);
        if (options.autoOpenTarget ?? true) {
          this.openHighlightedPayable();
        }
        if (options.successMessage) {
          this.notice.set(options.successMessage);
        }
        this.loading.set(false);
      },
      error: () => {
        this.wallet.set(null);
        this.orders.set([]);
        this.rentals.set([]);
        this.payments.set([]);
        this.transactions.set([]);
        this.selectedPayable.set(null);
        this.loadFailed.set(true);
        this.error.set('Data keuangan belum dapat dimuat.');
        this.loading.set(false);
      },
    });
  }

  changeHistoryPage(delta: number): void {
    if (this.historyBusy()) return;
    const isPayments = this.historyView() === 'PAYMENTS';
    const page = (isPayments ? this.paymentPage() : this.transactionPage()) + delta;
    if (page < 1 || page > (isPayments ? this.paymentPages() : this.transactionPages())) return;
    this.historyBusy.set(true);
    this.error.set(null);
    const request: Observable<PageResult<Payment | WalletTransaction>> = isPayments
      ? this.financeApi.listMyPayments(page)
      : this.financeApi.listWalletTransactions(page);
    request.subscribe({
      next: (result) => {
        if (isPayments) {
          this.payments.set(result.items as Payment[]);
          this.paymentPage.set(page);
          this.paymentPages.set(Math.max(1, result.meta.totalPages));
        } else {
          this.transactions.set(result.items as WalletTransaction[]);
          this.transactionPage.set(page);
          this.transactionPages.set(Math.max(1, result.meta.totalPages));
        }
        this.historyBusy.set(false);
      },
      error: () => {
        this.error.set('Riwayat belum dapat dimuat. Coba lagi.');
        this.historyBusy.set(false);
      },
    });
  }

  topUp({ amount, description }: TopUpSubmission): void {
    if (this.isMarkAsPaidMode()) {
      this.error.set('Pembayaran dikonfirmasi secara manual; saldo wallet tidak digunakan.');
      return;
    }
    if (!(amount > 0) || this.actionBusy()) return;
    const currency = (this.wallet()?.currency || 'IDR').toUpperCase();

    this.actionBusy.set(true);
    this.notice.set(null);
    this.error.set(null);
    this.financeApi
      .topUp(
        amount,
        currency,
        description,
        this.topUpIntent.forPayload({ amount, currency, description }),
      )
      .subscribe({
        next: (wallet) => {
          this.topUpIntent.clear();
          this.wallet.set(wallet);
          this.topUpAmountDue.set(0);
          this.topUpDescription.set('Isi saldo wallet');
          this.actionBusy.set(false);
          this.load({
            successMessage: 'Saldo wallet berhasil ditambahkan.',
            autoOpenTarget: true,
          });
        },
        error: (error) => {
          this.error.set(error?.error?.message || 'Pengisian saldo wallet gagal.');
          this.actionBusy.set(false);
        },
      });
  }

  shortReference(reference?: string | null): string {
    return shortReference(reference);
  }

  currencyLabel(currency?: string | null): string {
    return currency === 'IDR' || !currency ? 'Rp' : currency;
  }

  payAuctionOrder(order: Order): void {
    if (order.orderGroupId) {
      this.openGroupCheckout(order.orderGroupId);
      return;
    }

    this.pay('AUCTION_ORDER', order.id);
  }

  payRentalOrder(rental: RentalOrder): void {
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

  statusLabel(status: string): string {
    const labels: Record<string, string> = {
      PENDING: 'Menunggu',
      PENDING_PAYMENT: 'Menunggu pembayaran',
      CONFIRMED: 'Dikonfirmasi',
      COMPLETED: 'Selesai',
      SUCCEEDED: 'Berhasil',
      CANCELLED: 'Dibatalkan',
      FAILED: 'Gagal',
    };

    return labels[status] || status;
  }

  orderTypeLabel(orderType: string): string {
    const labels: Record<string, string> = {
      FORWARD_AUCTION: 'Lelang maju',
      REVERSE_AUCTION: 'Lelang balik',
      DIRECT_RENTAL: 'Sewa langsung',
    };

    return labels[orderType] || orderType;
  }

  paymentTargetLabel(targetType: PaymentTargetType): string {
    return targetType === 'AUCTION_ORDER' ? 'Pesanan lelang' : 'Pesanan sewa';
  }

  transactionTypeLabel(type: string): string {
    const labels: Record<string, string> = {
      TOP_UP: 'Isi saldo',
      PAYMENT: 'Pembayaran',
      REFUND: 'Pengembalian dana',
    };

    return labels[type] || type;
  }

  transactionDescriptionLabel(description?: string | null): string {
    if (!description) {
      return '-';
    }

    const initialPrefix = ['Seeded initial top up for ', 'Seeded initial isi saldo for '].find(
      (prefix) => description.startsWith(prefix),
    );
    if (initialPrefix) {
      return `Saldo awal untuk ${description.slice(initialPrefix.length)}`;
    }

    if (['Simulated wallet top up', 'Simulated wallet isi saldo'].includes(description)) {
      return 'Isi saldo wallet';
    }

    return description;
  }

  isHighlighted(targetType: PaymentTargetType, targetId?: string | null): boolean {
    const target = this.highlightedTarget();

    return Boolean(
      target && targetId && target.targetType === targetType && target.targetId === targetId,
    );
  }

  isPaymentHighlighted(payment: Payment): boolean {
    return this.isHighlighted(payment.targetType, payment.orderId || payment.rentalOrderId);
  }

  openAuctionReview(order: Order): void {
    if (this.actionBusy()) return;
    this.error.set(null);
    if (order.orderGroupId) {
      this.openGroupCheckout(order.orderGroupId);
      return;
    }
    this.selectedPayable.set({
      targetType: 'AUCTION_ORDER',
      targetId: order.id,
      title: 'Pesanan Lelang',
      subtitle: this.orderTypeLabel(order.orderType),
      status: order.status,
      amount: this.auctionAmountDue(order),
      currency: order.currency,
      assetName: this.assetName(order.assetId, order.asset),
      vendorLabel: order.vendor?.name || 'Seller terpilih',
      scheduleLabel: this.scheduleLabel(
        order.availability,
        order.bookingStartAt,
        order.bookingEndAt,
      ),
      referenceLabel: order.auction?.title || `#${shortReference(order.id)}`,
      source: order,
    });
  }

  openRentalReview(rental: RentalOrder): void {
    if (this.actionBusy()) return;
    this.error.set(null);
    this.selectedPayable.set({
      targetType: 'RENTAL_ORDER',
      targetId: rental.id,
      title: 'Sewa langsung',
      subtitle: 'Pesanan sewa',
      status: rental.status,
      amount: rentalAmountDue(rental),
      currency: rental.currency,
      assetName: this.assetName(rental.assetId, rental.asset),
      vendorLabel: rental.vendor?.name || rental.asset?.owner?.name || 'Seller',
      scheduleLabel: this.scheduleLabel(
        rental.availability,
        rental.bookingStartAt,
        rental.bookingEndAt,
      ),
      referenceLabel: rental.notes || `#${shortReference(rental.id)}`,
      source: rental,
    });
  }

  closeReview(): void {
    if (this.actionBusy()) return;
    this.selectedPayable.set(null);
  }

  private openGroupCheckout(groupId: string): void {
    reportNavigationFailure(this.router.navigate(['/orders/groups', groupId]), () =>
      this.error.set('Pembayaran bersama belum dapat dibuka. Coba melalui halaman Pesanan.'),
    );
  }

  paySelected(): void {
    const payable = this.selectedPayable();

    if (!payable || this.actionBusy()) {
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

    // The shared form then starts at the rounded shortfall and shows what remains after paying.
    this.topUpAmountDue.set(payable.amount);
    this.topUpDescription.set(
      `Isi saldo untuk ${this.paymentTargetLabel(payable.targetType)} #${shortReference(payable.targetId)}`,
    );
    this.closeReview();
    this.notice.set('Nominal isi saldo sudah disiapkan untuk target pembayaran yang dipilih.');
  }

  private pay(targetType: PaymentTargetType, targetId: string): void {
    if (this.isMarkAsPaidMode()) {
      this.error.set('Pembayaran dikonfirmasi secara manual; saldo wallet tidak digunakan.');
      return;
    }
    this.actionBusy.set(true);
    this.notice.set(null);
    this.error.set(null);
    this.financeApi.pay(targetType, targetId).subscribe({
      next: () => {
        this.selectedPayable.set(null);
        this.actionBusy.set(false);
        this.load({
          successMessage: 'Pembayaran dari saldo wallet berhasil.',
          autoOpenTarget: false,
        });
      },
      error: (error) => {
        this.error.set(
          error?.error?.message || 'Pembayaran gagal. Periksa saldo wallet dan status pesanan.',
        );
        this.actionBusy.set(false);
      },
    });
  }

  private moveHighlightedFirst<T extends { id: string }>(
    items: T[],
    targetType: PaymentTargetType,
  ): T[] {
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

    return 'Produk sewa';
  }

  private scheduleLabel(
    availability?: Availability | null,
    fallbackStart?: string | null,
    fallbackEnd?: string | null,
  ): string {
    const start = fallbackStart || availability?.startAt;
    const end = fallbackEnd || availability?.endAt;

    if (!start || !end) {
      return '-';
    }

    return bookingRange.transform(start, end);
  }
}
