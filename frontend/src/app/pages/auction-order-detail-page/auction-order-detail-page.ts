import { DatePipe, DecimalPipe } from '@angular/common';
import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import {
  LucideArrowRight,
  LucideBadgeCheck,
  LucideCalendarClock,
  LucideCheck,
  LucideCheckCircle2,
  LucideChevronLeft,
  LucideClock3,
  LucideCreditCard,
  LucideFileText,
  LucideGavel,
  LucidePlus,
  LucideReceiptText,
  LucideShieldCheck,
  LucideUserRound,
  LucideWalletCards,
} from '@lucide/angular';
import { forkJoin } from 'rxjs';

import { FinanceApiService } from '../../core/finance-api.service';
import { Order, OrderStatus, Payment, Wallet } from '../../core/models';
import { OperationsApiService } from '../../core/operations-api.service';
import { SessionService } from '../../core/session.service';
import { WorkspaceStoreService } from '../../core/workspace-store.service';

@Component({
  selector: 'app-auction-order-detail-page',
  imports: [
    DatePipe,
    DecimalPipe,
    ReactiveFormsModule,
    RouterLink,
    LucideArrowRight,
    LucideBadgeCheck,
    LucideCalendarClock,
    LucideCheck,
    LucideCheckCircle2,
    LucideChevronLeft,
    LucideClock3,
    LucideCreditCard,
    LucideFileText,
    LucideGavel,
    LucidePlus,
    LucideReceiptText,
    LucideShieldCheck,
    LucideUserRound,
    LucideWalletCards,
  ],
  templateUrl: './auction-order-detail-page.html',
  styleUrl: './auction-order-detail-page.scss',
})
export class AuctionOrderDetailPage implements OnInit {
  private readonly fb = inject(FormBuilder);
  private readonly route = inject(ActivatedRoute);
  private readonly financeApi = inject(FinanceApiService);
  private readonly operationsApi = inject(OperationsApiService);
  readonly session = inject(SessionService);
  private readonly store = inject(WorkspaceStoreService);

  readonly order = signal<Order | null>(null);
  readonly wallet = signal<Wallet | null>(null);
  readonly payment = signal<Payment | null>(null);
  readonly loading = signal(true);
  readonly action = signal<'TOP_UP' | 'PAY' | null>(null);
  readonly notice = signal<string | null>(null);
  readonly error = signal<string | null>(null);

  readonly topUpForm = this.fb.nonNullable.group({
    amount: [100000, [Validators.required, Validators.min(1)]],
  });

  readonly isBuyer = computed(() => this.order()?.buyerId === this.session.user().id);
  readonly isPaid = computed(() => ['CONFIRMED', 'COMPLETED'].includes(this.order()?.status || ''));
  readonly shortfall = computed(() => {
    const order = this.order();
    if (!order) return 0;
    return Math.max(0, order.amount - (this.wallet()?.balance || 0));
  });
  readonly timeline = computed(() =>
    [...(this.order()?.timeline || [])].sort(
      (left, right) => Date.parse(left.occurredAt) - Date.parse(right.occurredAt),
    ),
  );

  ngOnInit(): void {
    const orderId = this.route.snapshot.paramMap.get('id');

    if (!orderId) {
      this.error.set('Pesanan tidak ditemukan.');
      this.loading.set(false);
      return;
    }

    this.load(orderId);
  }

  topUp(): void {
    const order = this.order();
    if (!order || !this.isBuyer() || this.topUpForm.invalid || this.action()) {
      this.topUpForm.markAllAsTouched();
      return;
    }

    const amount = this.topUpForm.controls.amount.value;
    this.action.set('TOP_UP');
    this.clearFeedback();

    if (this.session.mode() === 'demo') {
      this.wallet.set(
        this.store.topUpWallet(this.session.user(), {
          amount,
          currency: order.currency,
          description: 'Top up untuk pembayaran pesanan lelang',
        }),
      );
      this.notice.set('Saldo wallet simulasi berhasil ditambahkan.');
      this.action.set(null);
      return;
    }

    this.financeApi
      .topUp(amount, order.currency, 'Top up untuk pembayaran pesanan lelang')
      .subscribe({
        next: (wallet) => {
          this.wallet.set(wallet);
          this.notice.set('Saldo wallet simulasi berhasil ditambahkan.');
          this.action.set(null);
        },
        error: (error) => {
          this.error.set(error?.error?.message || 'Top-up simulasi belum berhasil.');
          this.action.set(null);
        },
      });
  }

  pay(): void {
    const order = this.order();

    if (
      !order ||
      !this.isBuyer() ||
      order.status !== 'PENDING_PAYMENT' ||
      this.shortfall() > 0 ||
      this.action()
    ) {
      return;
    }

    this.action.set('PAY');
    this.clearFeedback();

    if (this.session.mode() === 'demo') {
      try {
        this.payment.set(this.store.payAuctionOrder(this.session.user(), order.id));
        this.order.set(this.store.orders().find((item) => item.id === order.id) || order);
        this.wallet.set(this.store.ensureWallet(this.session.user()));
      } catch (error) {
        this.error.set(
          error instanceof Error ? error.message : 'Pembayaran simulasi belum berhasil.',
        );
      } finally {
        this.action.set(null);
      }
      return;
    }

    this.financeApi.pay('AUCTION_ORDER', order.id).subscribe({
      next: (payment) => {
        this.payment.set(payment);
        this.refreshAfterPayment(order.id);
      },
      error: (error) => {
        this.error.set(error?.error?.message || 'Pembayaran simulasi belum berhasil.');
        this.action.set(null);
      },
    });
  }

  suggestedTopUp(): number {
    const shortfall = this.shortfall();
    return shortfall > 0 ? Math.ceil(shortfall / 10000) * 10000 : 100000;
  }

  useSuggestedTopUp(): void {
    this.topUpForm.controls.amount.setValue(this.suggestedTopUp());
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

  orderTypeLabel(order: Order): string {
    return order.orderType === 'REVERSE_AUCTION' ? 'Lelang balik' : 'Lelang maju';
  }

  private load(orderId: string): void {
    if (this.session.mode() === 'demo') {
      const order = this.store
        .ordersForUser(this.session.user())
        .find((item) => item.id === orderId);
      this.order.set(order || null);
      if (order?.buyerId === this.session.user().id) {
        this.wallet.set(this.store.ensureWallet(this.session.user()));
      }
      this.syncSuggestedAmount();
      this.loading.set(false);
      return;
    }

    this.operationsApi.getOrder(orderId).subscribe({
      next: (order) => {
        this.order.set(order);
        if (order.buyerId !== this.session.user().id) {
          this.loading.set(false);
          return;
        }

        this.financeApi.getWallet().subscribe({
          next: (wallet) => {
            this.wallet.set(wallet);
            this.syncSuggestedAmount();
            this.loading.set(false);
          },
          error: (error) => {
            this.error.set(error?.error?.message || 'Wallet simulasi belum dapat dimuat.');
            this.loading.set(false);
          },
        });
      },
      error: (error) => {
        this.error.set(error?.error?.message || 'Detail pesanan belum dapat dimuat.');
        this.loading.set(false);
      },
    });
  }

  private refreshAfterPayment(orderId: string): void {
    forkJoin({
      order: this.operationsApi.getOrder(orderId),
      wallet: this.financeApi.getWallet(),
    }).subscribe({
      next: ({ order, wallet }) => {
        this.order.set(order);
        this.wallet.set(wallet);
        this.action.set(null);
      },
      error: () => {
        this.notice.set('Pembayaran berhasil. Muat ulang halaman untuk melihat status terbaru.');
        this.action.set(null);
      },
    });
  }

  private syncSuggestedAmount(): void {
    this.topUpForm.controls.amount.setValue(this.suggestedTopUp());
  }

  private clearFeedback(): void {
    this.notice.set(null);
    this.error.set(null);
  }
}
