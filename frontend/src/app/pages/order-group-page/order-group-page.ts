import { DatePipe } from '@angular/common';
import { Component, DestroyRef, OnInit, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { AppIcon } from '../../shared/icon/icon';
import { forkJoin, of } from 'rxjs';

import { FinanceApiService } from '../../core/finance-api.service';
import { MarketApiService } from '../../core/market-api.service';
import { OrderGroup, OrderStatus, Wallet } from '../../core/models';
import { SessionService } from '../../core/session.service';
import { MoneyPipe } from '../../shared/money.pipe';

const STATUS_LABELS: Record<OrderStatus, string> = {
  PENDING_PAYMENT: 'Menunggu pembayaran',
  CONFIRMED: 'Dibayar',
  CANCELLED: 'Dibatalkan',
  COMPLETED: 'Selesai',
};

/** One checkout for every Seller in a multi-Seller allocation. */
@Component({
  selector: 'app-order-group-page',
  imports: [DatePipe, FormsModule, RouterLink, MoneyPipe, AppIcon],
  templateUrl: './order-group-page.html',
  styleUrl: './order-group-page.scss',
})
export class OrderGroupPage implements OnInit {
  private readonly route = inject(ActivatedRoute);
  private readonly destroyRef = inject(DestroyRef);
  private readonly marketApi = inject(MarketApiService);
  private readonly financeApi = inject(FinanceApiService);
  readonly session = inject(SessionService);

  readonly group = signal<OrderGroup | null>(null);
  readonly wallet = signal<Wallet | null>(null);
  readonly loading = signal(true);
  readonly loadFailed = signal(false);
  readonly action = signal<'PAY' | 'CANCEL' | 'MARK_PAID' | null>(null);
  readonly error = signal<string | null>(null);
  readonly notice = signal<string | null>(null);
  readonly cancelOpen = signal(false);
  cancelReason = '';
  markPaidNote = '';
  private payKey: string | null = null;

  readonly isAdmin = computed(() => this.session.user().roles.includes('ADMIN'));
  readonly isBuyer = computed(() => this.group()?.buyerId === this.session.user().id);
  readonly pending = computed(() => this.group()?.status === 'PENDING_PAYMENT');
  readonly expired = computed(() => {
    const group = this.group();
    return Boolean(group && Date.parse(group.paymentExpiresAt) <= Date.now());
  });
  readonly totalUnits = computed(() =>
    (this.group()?.orders || []).reduce((sum, order) => sum + (order.quantity ?? 1), 0),
  );
  // totalAmount is the rent only; the one debit is the rent plus every Seller's deposit.
  readonly depositTotal = computed(() =>
    (this.group()?.orders || []).reduce((sum, order) => sum + (order.depositAmount ?? 0), 0),
  );
  readonly totalDue = computed(() => (this.group()?.totalAmount ?? 0) + this.depositTotal());
  readonly shortfall = computed(() => {
    const wallet = this.wallet();
    if (!this.group() || !wallet) return 0;
    return Math.max(0, this.totalDue() - wallet.balance);
  });

  ngOnInit(): void {
    this.load();
  }

  statusLabel(status: OrderStatus): string {
    return STATUS_LABELS[status] ?? status;
  }

  load(): void {
    const id = this.route.snapshot.paramMap.get('id') || '';
    this.loading.set(true);
    this.loadFailed.set(false);
    forkJoin({
      group: this.marketApi.getOrderGroup(id),
      wallet: this.isAdmin() ? of(null) : this.financeApi.getWallet(),
    })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: ({ group, wallet }) => {
          this.group.set(group);
          this.wallet.set(wallet);
          this.loading.set(false);
        },
        error: (error) => {
          this.error.set(error?.error?.message || 'Alokasi belum dapat dimuat.');
          this.loadFailed.set(true);
          this.loading.set(false);
        },
      });
  }

  pay(): void {
    const group = this.group();
    if (!group || !this.isBuyer() || !this.pending() || this.shortfall() > 0 || this.action())
      return;
    this.action.set('PAY');
    this.clearFeedback();
    // Reuse the key on retry so a timed-out request cannot charge the group twice.
    this.payKey ??= crypto.randomUUID();
    this.financeApi.payOrderGroup(group.id, this.payKey).subscribe({
      next: (paid) => {
        this.payKey = null;
        this.group.set(paid);
        this.notice.set('Pembayaran berhasil. Setiap Seller sudah menerima pesanannya.');
        this.financeApi.getWallet().subscribe((wallet) => this.wallet.set(wallet));
        this.action.set(null);
      },
      error: (error) => {
        if (error?.status && error.status < 500) this.payKey = null;
        this.error.set(error?.error?.message || 'Pembayaran belum berhasil.');
        this.action.set(null);
      },
    });
  }

  markPaid(): void {
    const group = this.group();
    if (!group || !this.isAdmin() || !this.pending() || this.action()) return;
    this.action.set('MARK_PAID');
    this.clearFeedback();
    this.financeApi.markOrderGroupPaid(group.id, this.markPaidNote.trim() || undefined).subscribe({
      next: (paid) => {
        this.group.set(paid);
        this.notice.set('Seluruh alokasi ditandai lunas.');
        this.action.set(null);
      },
      error: (error) => {
        this.error.set(error?.error?.message || 'Alokasi belum dapat ditandai lunas.');
        this.action.set(null);
      },
    });
  }

  cancel(): void {
    const group = this.group();
    const reason = this.cancelReason.trim();
    if (!group || !this.pending() || this.action()) return;
    if (this.isAdmin() && reason.length < 10) {
      this.error.set('Tulis alasan pembatalan minimal 10 karakter.');
      return;
    }
    this.action.set('CANCEL');
    this.clearFeedback();
    this.marketApi.cancelOrderGroup(group.id, reason || undefined).subscribe({
      next: (cancelled) => {
        this.group.set(cancelled);
        this.cancelOpen.set(false);
        this.notice.set('Alokasi dibatalkan. Jadwal semua Seller sudah dilepas.');
        this.action.set(null);
      },
      error: (error) => {
        this.error.set(error?.error?.message || 'Alokasi belum dapat dibatalkan.');
        this.action.set(null);
      },
    });
  }

  private clearFeedback(): void {
    this.error.set(null);
    this.notice.set(null);
  }
}
