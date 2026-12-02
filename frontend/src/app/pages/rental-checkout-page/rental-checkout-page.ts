import { TopUpForm } from '../../shared/top-up-form/top-up-form';
import { AppModal } from '../../shared/modal/modal';
import { DatePipe } from '@angular/common';
import { Component, DestroyRef, OnInit, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { AppIcon } from '../../shared/icon/icon';
import { Subscription, catchError, distinctUntilChanged, forkJoin, map, of } from 'rxjs';

import { FinanceApiService } from '../../core/finance-api.service';
import { RetryIntent } from '../../core/retry-intent';
import { listingThumbnailUrl } from '../../core/listing-media';
import { Payment, PaymentSimulationMode, RentalOrder, Wallet } from '../../core/models';
import { rentalDurationUnitLabel } from '../../core/rental-booking';
import { rentalAmountDue, subtractMoney } from '../../core/money';
import { RentalApiService } from '../../core/rental-api.service';
import { shortReference } from '../../core/order-display';
import { RentalFlowSteps } from '../../shared/rental-flow-steps/rental-flow-steps';

import { MoneyPipe } from '../../shared/money.pipe';
import { transactionAddress } from '../../core/region-address';

@Component({
  selector: 'app-rental-checkout-page',
  imports: [AppModal, MoneyPipe, DatePipe, RouterLink, AppIcon, RentalFlowSteps, TopUpForm],
  templateUrl: './rental-checkout-page.html',
  styleUrl: './rental-checkout-page.scss',
})
export class RentalCheckoutPage implements OnInit {
  private readonly topUpIntent = new RetryIntent();
  readonly transactionAddress = transactionAddress;
  private readonly destroyRef = inject(DestroyRef);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly financeApi = inject(FinanceApiService);
  private readonly rentalApi = inject(RentalApiService);

  readonly rental = signal<RentalOrder | null>(null);
  readonly wallet = signal<Wallet | null>(null);
  readonly payment = signal<Payment | null>(null);
  readonly paymentMode = signal<PaymentSimulationMode>('WALLET');
  readonly isMarkAsPaidMode = computed(() => this.paymentMode() === 'MARK_AS_PAID');
  private readonly nowMs = signal(Date.now());
  private loadSubscription: Subscription | null = null;
  readonly loading = signal(true);
  readonly loadFailed = signal(false);
  readonly action = signal<'TOP_UP' | 'PAY' | null>(null);
  readonly notice = signal<string | null>(null);
  readonly error = signal<string | null>(null);
  readonly brokenListingImageUrl = signal<string | null>(null);
  readonly topUpModalOpen = signal(false);
  readonly topUpCompleted = signal(false);
  readonly lastTopUpAmount = signal(0);
  readonly paymentModalOpen = signal(false);
  readonly paymentCompleted = signal(false);

  readonly listingImageUrl = computed(() => {
    const imageUrl = listingThumbnailUrl(this.rental()?.asset);
    return imageUrl && imageUrl !== this.brokenListingImageUrl() ? imageUrl : null;
  });

  // Rent plus the simulated deposit; the wallet must cover both.
  readonly amountDue = computed(() => {
    const rental = this.rental();
    return rental ? rentalAmountDue(rental) : 0;
  });

  readonly shortfall = computed(() => {
    const wallet = this.wallet();

    if (!this.rental()) return 0;
    return Math.max(0, subtractMoney(this.amountDue(), wallet?.balance || 0));
  });

  readonly paid = computed(() => this.paymentCompleted());

  readonly remainingBalance = computed(() => {
    if (!this.rental()) return 0;
    return Math.max(0, subtractMoney(this.wallet()?.balance || 0, this.amountDue()));
  });

  constructor() {
    const timer = setInterval(() => this.nowMs.set(Date.now()), 30_000);
    this.destroyRef.onDestroy(() => {
      clearInterval(timer);
      this.loadSubscription?.unsubscribe();
    });
  }

  ngOnInit(): void {
    const paramMap$ = this.route.paramMap ?? of(this.route.snapshot.paramMap);
    paramMap$
      .pipe(
        map((params) => params.get('id')),
        distinctUntilChanged(),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe((rentalId) => {
        if (!rentalId) {
          this.error.set('Pesanan tidak ditemukan.');
          this.loading.set(false);
          return;
        }
        this.load(rentalId);
      });
  }

  retryLoad(): void {
    const rentalId = this.route.snapshot.paramMap.get('id');
    if (rentalId) this.load(rentalId);
  }

  // The shared top-up form already refuses an amount that leaves the order unpaid; recheck here.
  topUp(amount: number): void {
    if (this.isMarkAsPaidMode()) {
      this.error.set(
        'Pembayaran dikonfirmasi langsung oleh Admin (mode MARK_AS_PAID); saldo wallet tidak digunakan.',
      );
      return;
    }
    const balance = this.wallet()?.balance || 0;
    if (
      !(amount > 0) ||
      this.action() ||
      this.paymentExpired() ||
      subtractMoney(this.amountDue(), subtractMoney(balance, -amount)) > 0
    ) {
      this.error.set('Nominal isi saldo belum cukup untuk membayar pesanan ini.');
      return;
    }

    this.lastTopUpAmount.set(amount);
    this.action.set('TOP_UP');
    this.notice.set(null);
    this.error.set(null);

    this.financeApi
      .topUp(
        amount,
        this.rental()?.currency || 'IDR',
        'Isi saldo untuk pembayaran sewa',
        this.topUpIntent.forPayload({
          amount,
          rentalId: this.rental()?.id,
          currency: this.rental()?.currency || 'IDR',
        }),
      )
      .subscribe({
        next: (wallet) => {
          this.topUpIntent.clear();
          this.wallet.set(wallet);
          this.notice.set('Saldo berhasil ditambahkan.');
          this.topUpCompleted.set(true);
          this.action.set(null);
        },
        error: (error) => {
          this.error.set(error?.error?.message || 'Top-up belum berhasil.');
          this.action.set(null);
        },
      });
  }

  pay(): void {
    if (this.isMarkAsPaidMode()) {
      this.error.set(
        'Pembayaran dikonfirmasi langsung oleh Admin (mode MARK_AS_PAID); saldo wallet tidak digunakan.',
      );
      return;
    }

    const rental = this.rental();

    if (!rental || rental.status !== 'PENDING_PAYMENT' || this.shortfall() > 0 || this.action()) {
      return;
    }

    if (this.paymentExpired()) {
      this.error.set('Batas pembayaran telah berakhir. Buat booking baru untuk melanjutkan.');
      return;
    }

    this.action.set('PAY');
    this.notice.set(null);
    this.error.set(null);

    this.financeApi.pay('RENTAL_ORDER', rental.id).subscribe({
      next: (payment) => {
        this.payment.set(payment);
        this.refreshAfterPayment(rental.id);
      },
      error: (error) => {
        this.error.set(error?.error?.message || 'Pembayaran belum berhasil.');
        this.action.set(null);
      },
    });
  }

  suggestedTopUp(): number {
    const shortfall = this.shortfall();
    return shortfall > 0 ? Math.ceil(shortfall / 10000) * 10000 : 100000;
  }

  openTopUpModal(): void {
    if (this.action() || this.isMarkAsPaidMode() || this.paymentExpired()) return;

    this.error.set(null);
    this.topUpCompleted.set(false);
    this.topUpModalOpen.set(true);
  }

  closeTopUpModal(): void {
    if (this.action() === 'TOP_UP') return;
    this.topUpModalOpen.set(false);
    this.topUpCompleted.set(false);
    this.error.set(null);
  }

  continueAfterTopUp(): void {
    this.topUpModalOpen.set(false);
    this.topUpCompleted.set(false);
  }

  openPaymentConfirmation(): void {
    if (this.isMarkAsPaidMode()) return;

    const rental = this.rental();

    if (
      !rental ||
      rental.status !== 'PENDING_PAYMENT' ||
      this.shortfall() > 0 ||
      this.paymentExpired() ||
      this.action()
    ) {
      return;
    }

    this.error.set(null);
    this.paymentModalOpen.set(true);
  }

  closePaymentConfirmation(): void {
    if (this.action() === 'PAY') return;
    this.paymentModalOpen.set(false);
    this.error.set(null);
  }

  openOrder(rentalId: string): void {
    this.openTracking(rentalId, true);
  }

  durationUnitLabel(value?: string | null): string {
    return rentalDurationUnitLabel(value);
  }

  shortReference(reference: string): string {
    return shortReference(reference);
  }

  paymentExpired(): boolean {
    const expiresAt = this.rental()?.paymentExpiresAt;
    if (!expiresAt) return false;

    const timestamp = Date.parse(expiresAt);
    return Number.isFinite(timestamp) && timestamp <= this.nowMs();
  }

  markListingImageBroken(imageUrl: string): void {
    this.brokenListingImageUrl.set(imageUrl);
  }

  private load(rentalId: string): void {
    this.loadSubscription?.unsubscribe();
    this.loading.set(true);
    this.loadFailed.set(false);
    this.error.set(null);

    const policy$ = (
      this.rentalApi.getBookingPolicy?.() ??
      this.financeApi.getBookingPolicy?.() ??
      of(null)
    ).pipe(catchError(() => of(null)));

    this.loadSubscription = forkJoin({
      rental: this.rentalApi.getRental(rentalId),
      policy: policy$,
    }).subscribe({
      next: ({ rental, policy }) => {
        if (policy?.paymentSimulationMode) {
          this.paymentMode.set(policy.paymentSimulationMode);
        }
        this.rental.set(rental);

        if (rental.status !== 'PENDING_PAYMENT') {
          this.loading.set(false);
          this.openTracking(rental.id);
          return;
        }

        if (this.paymentExpired() || this.isMarkAsPaidMode()) {
          this.loading.set(false);
          return;
        }

        this.financeApi.getWallet().subscribe({
          next: (wallet) => {
            this.wallet.set(wallet);
            this.loading.set(false);
          },
          error: (error) => {
            this.loadFailed.set(true);
            this.error.set(error?.error?.message || 'Wallet belum dapat dimuat.');
            this.loading.set(false);
          },
        });
      },
      error: (error) => {
        this.rental.set(null);
        this.wallet.set(null);
        this.loadFailed.set(true);
        this.error.set(error?.error?.message || 'Pembayaran belum dapat dimuat.');
        this.loading.set(false);
      },
    });
  }

  private refreshAfterPayment(rentalId: string): void {
    forkJoin({
      rental: this.rentalApi.getRental(rentalId),
      wallet: this.financeApi.getWallet(),
    }).subscribe({
      next: ({ rental, wallet }) => {
        this.rental.set(rental);
        this.wallet.set(wallet);
        this.action.set(null);
        this.paymentModalOpen.set(false);
        this.paymentCompleted.set(true);
      },
      error: () => {
        const rental = this.rental();
        const wallet = this.wallet();

        if (rental) {
          this.rental.set({ ...rental, status: 'CONFIRMED' });
        }
        if (rental && wallet) {
          this.wallet.set({
            ...wallet,
            balance: Math.max(0, subtractMoney(wallet.balance, rentalAmountDue(rental))),
          });
        }
        this.action.set(null);
        this.paymentModalOpen.set(false);
        this.paymentCompleted.set(true);
      },
    });
  }

  private openTracking(rentalId: string, paymentCompleted = false): void {
    void this.router.navigate(['/orders/rentals', rentalId], {
      replaceUrl: true,
      queryParams: paymentCompleted ? { payment: 'success' } : undefined,
    });
  }
}
