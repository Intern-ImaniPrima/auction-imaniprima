import { DatePipe } from '@angular/common';
import { Component, DestroyRef, OnInit, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { AppIcon } from '../../shared/icon/icon';
import { Subscription, distinctUntilChanged, map } from 'rxjs';

import { FinanceApiService } from '../../core/finance-api.service';
import { attributeOptionLabel } from '../../core/category-attributes';
import { transactionAddress } from '../../core/region-address';
import { PaymentReceipt, PaymentSimulationMode, PaymentTargetType } from '../../core/models';
import { shortReference } from '../../core/order-display';
import { serviceDurationLabel } from '../../core/service-pricing';
import { rentalDurationUnitLabel } from '../../core/rental-booking';
import { BookingRangePipe } from '../../shared/booking-range.pipe';
import { OrderSpecificationSnapshotPanel } from '../../shared/order-specification-snapshot/order-specification-snapshot';

import { MoneyPipe } from '../../shared/money.pipe';

@Component({
  selector: 'app-transaction-receipt-page',
  imports: [
    MoneyPipe,
    DatePipe,
    BookingRangePipe,
    OrderSpecificationSnapshotPanel,

    RouterLink,
    AppIcon,
  ],
  templateUrl: './transaction-receipt-page.html',
  styleUrl: './transaction-receipt-page.scss',
})
export class TransactionReceiptPage implements OnInit {
  readonly durationUnitLabel = rentalDurationUnitLabel;
  readonly transactionAddress = transactionAddress;
  private readonly route = inject(ActivatedRoute);
  private readonly financeApi = inject(FinanceApiService);

  readonly receipt = signal<PaymentReceipt | null>(null);
  readonly loading = signal(true);
  readonly error = signal<string | null>(null);
  readonly serviceSchedule = computed(() => {
    const transaction = this.receipt()?.transaction;
    const snapshot = transaction?.specificationSnapshot;
    const pricing = transaction?.pricing;
    const start =
      pricing?.bookingStartAt ||
      snapshot?.offer?.startAt ||
      snapshot?.availability?.startAt ||
      snapshot?.request?.startAt;
    const end =
      pricing?.bookingEndAt ||
      snapshot?.offer?.endAt ||
      snapshot?.availability?.endAt ||
      snapshot?.request?.endAt;
    return start && end ? { start, end, duration: serviceDurationLabel(start, end) } : null;
  });

  private readonly destroyRef = inject(DestroyRef);
  private targetType: PaymentTargetType = 'AUCTION_ORDER';
  private targetId = '';
  private loadSubscription: Subscription | null = null;

  ngOnInit(): void {
    this.destroyRef.onDestroy(() => this.loadSubscription?.unsubscribe());
    this.targetType =
      (this.route.snapshot.data['receiptTargetType'] as PaymentTargetType | undefined) ||
      'AUCTION_ORDER';
    if (this.route.paramMap) {
      this.route.paramMap
        .pipe(
          map((params) => params.get('id') || ''),
          distinctUntilChanged(),
          takeUntilDestroyed(this.destroyRef),
        )
        .subscribe((id) => this.loadReceipt(id));
      return;
    }
    this.loadReceipt(this.route.snapshot.paramMap.get('id') || '');
  }

  private loadReceipt(targetId: string): void {
    this.loadSubscription?.unsubscribe();
    this.targetId = targetId;
    this.error.set(null);

    if (!this.targetId) {
      this.receipt.set(null);
      this.error.set('Bukti transaksi tidak ditemukan.');
      this.loading.set(false);
      return;
    }

    this.loading.set(true);
    this.loadSubscription = this.financeApi.getReceipt(this.targetType, this.targetId).subscribe({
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
    return mode === 'MARK_AS_PAID' ? 'Konfirmasi pembayaran manual' : 'Wallet';
  }

  currencyPrefix(currency?: string | null): string {
    return currency === 'IDR' ? 'Rp' : currency || '';
  }

  shortReference(reference: string): string {
    return shortReference(reference);
  }

  formatValue(value: unknown, options?: unknown): string {
    if (
      value &&
      typeof value === 'object' &&
      !Array.isArray(value) &&
      Object.keys(value).length === 1 &&
      (value as Record<string, unknown>)['preference'] === 'ANY'
    )
      return 'Tidak ada preferensi';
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

    return attributeOptionLabel(String(value), options);
  }

  printReceipt(): void {
    window.print();
  }

  private humanizeKey(key: string): string {
    const label = key
      .replace(/([a-z])([A-Z])/g, '$1 $2')
      .replace(/[_-]+/g, ' ')
      .trim();

    return label ? `${label.charAt(0).toUpperCase()}${label.slice(1)}` : key;
  }
}
