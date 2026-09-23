import { DatePipe, DecimalPipe } from '@angular/common';
import { Component, OnInit, inject, signal } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import {
  LucideCalendarClock,
  LucideCheckCircle2,
  LucideChevronLeft,
  LucidePrinter,
  LucideReceiptText,
  LucideShieldCheck,
  LucideUsersRound,
} from '@lucide/angular';

import { FinanceApiService } from '../../core/finance-api.service';
import { PaymentReceipt, PaymentSimulationMode, PaymentTargetType } from '../../core/models';
import { SessionService } from '../../core/session.service';
import { WorkspaceStoreService } from '../../core/workspace-store.service';

@Component({
  selector: 'app-transaction-receipt-page',
  imports: [
    DatePipe,
    DecimalPipe,
    RouterLink,
    LucideCalendarClock,
    LucideCheckCircle2,
    LucideChevronLeft,
    LucidePrinter,
    LucideReceiptText,
    LucideShieldCheck,
    LucideUsersRound,
  ],
  templateUrl: './transaction-receipt-page.html',
  styleUrl: './transaction-receipt-page.scss',
})
export class TransactionReceiptPage implements OnInit {
  private readonly route = inject(ActivatedRoute);
  private readonly financeApi = inject(FinanceApiService);
  private readonly session = inject(SessionService);
  private readonly store = inject(WorkspaceStoreService);

  readonly receipt = signal<PaymentReceipt | null>(null);
  readonly loading = signal(true);
  readonly error = signal<string | null>(null);

  private targetType: PaymentTargetType = 'AUCTION_ORDER';
  private targetId = '';

  ngOnInit(): void {
    this.targetType =
      (this.route.snapshot.data['receiptTargetType'] as PaymentTargetType | undefined) ||
      'AUCTION_ORDER';
    this.targetId = this.route.snapshot.paramMap.get('id') || '';

    if (!this.targetId) {
      this.error.set('Bukti transaksi tidak ditemukan.');
      this.loading.set(false);
      return;
    }

    if (this.session.mode() === 'demo') {
      this.loadDemoReceipt();
      return;
    }

    this.financeApi.getReceipt(this.targetType, this.targetId).subscribe({
      next: (receipt) => {
        this.receipt.set(receipt);
        this.loading.set(false);
      },
      error: (error) => {
        this.error.set(
          error?.error?.message ||
            'Bukti transaksi belum dapat dimuat. Pastikan pembayaran sudah dikonfirmasi.',
        );
        this.loading.set(false);
      },
    });
  }

  backRoute(): string[] {
    return this.targetType === 'RENTAL_ORDER'
      ? ['/orders/rentals', this.targetId]
      : ['/orders', this.targetId];
  }

  transactionTypeLabel(receipt: PaymentReceipt): string {
    const labels: Record<PaymentReceipt['transaction']['orderType'], string> = {
      DIRECT_RENTAL: 'Sewa langsung',
      FORWARD_AUCTION: 'Lelang maju',
      REVERSE_AUCTION: 'Lelang balik',
    };

    return labels[receipt.transaction.orderType];
  }

  paymentModeLabel(mode: PaymentSimulationMode): string {
    return mode === 'MARK_AS_PAID' ? 'Ditandai lunas oleh admin' : 'Wallet simulasi';
  }

  currencyPrefix(currency?: string | null): string {
    return currency === 'IDR' ? 'Rp' : currency || '';
  }

  shortReference(reference: string): string {
    return reference.length > 12 ? reference.slice(-8).toUpperCase() : reference.toUpperCase();
  }

  formatValue(value: unknown): string {
    if (value === null || value === undefined || value === '') {
      return 'Tidak dicantumkan';
    }

    if (typeof value === 'boolean') {
      return value ? 'Ya' : 'Tidak';
    }

    if (typeof value === 'number') {
      return new Intl.NumberFormat('id-ID').format(value);
    }

    if (Array.isArray(value)) {
      return value.map((item) => this.formatValue(item)).join(', ');
    }

    if (typeof value === 'object') {
      return Object.entries(value as Record<string, unknown>)
        .map(([key, item]) => `${this.humanizeKey(key)}: ${this.formatValue(item)}`)
        .join(', ');
    }

    return String(value);
  }

  printReceipt(): void {
    window.print();
  }

  private loadDemoReceipt(): void {
    const payment = this.store
      .payments()
      .find((item) =>
        this.targetType === 'AUCTION_ORDER'
          ? item.orderId === this.targetId
          : item.rentalOrderId === this.targetId,
      );
    const target =
      this.targetType === 'AUCTION_ORDER'
        ? this.store.orders().find((item) => item.id === this.targetId)
        : this.store.rentals().find((item) => item.id === this.targetId);
    const userId = this.session.user().id;
    const canView =
      this.session.hasRole('ADMIN') || target?.buyerId === userId || target?.vendorId === userId;

    if (!canView) {
      this.error.set('Anda tidak memiliki akses ke bukti transaksi ini.');
    } else if (!payment?.receiptSnapshot) {
      this.error.set('Bukti transaksi tersedia setelah pembayaran simulasi berhasil.');
    } else {
      this.receipt.set(payment.receiptSnapshot);
    }

    this.loading.set(false);
  }

  private humanizeKey(key: string): string {
    const label = key
      .replace(/([a-z])([A-Z])/g, '$1 $2')
      .replace(/[_-]+/g, ' ')
      .trim();

    return label ? `${label.charAt(0).toUpperCase()}${label.slice(1)}` : key;
  }
}
