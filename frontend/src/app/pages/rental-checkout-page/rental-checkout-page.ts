import { DatePipe } from '@angular/common';
import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import {
  LucideArrowRight,
  LucideBadgeCheck,
  LucideCalendarDays,
  LucideCheck,
  LucideCheckCircle2,
  LucideClock3,
  LucideCreditCard,
  LucideFileText,
  LucideReceiptText,
  LucideRefreshCw,
  LucideTriangleAlert,
  LucideWalletCards,
  LucideX,
} from '@lucide/angular';
import { forkJoin } from 'rxjs';

import { FinanceApiService } from '../../core/finance-api.service';
import { listingThumbnailUrl } from '../../core/listing-media';
import { Payment, RentalOrder, Wallet } from '../../core/models';
import { rentalDurationUnitLabel } from '../../core/rental-booking';
import { subtractMoney } from '../../core/money';
import { RentalApiService } from '../../core/rental-api.service';
import { SessionService } from '../../core/session.service';
import { WorkspaceStoreService } from '../../core/workspace-store.service';
import { RentalFlowSteps } from '../../shared/rental-flow-steps/rental-flow-steps';

import { MoneyPipe } from '../../shared/money.pipe';

@Component({
  selector: 'app-rental-checkout-page',
  imports: [
    MoneyPipe,
    DatePipe,
    ReactiveFormsModule,
    RouterLink,
    LucideArrowRight,
    LucideBadgeCheck,
    LucideCalendarDays,
    LucideCheck,
    LucideCheckCircle2,
    LucideClock3,
    LucideCreditCard,
    LucideFileText,
    LucideReceiptText,
    LucideRefreshCw,
    LucideTriangleAlert,
    LucideWalletCards,
    LucideX,
    RentalFlowSteps,
  ],
  templateUrl: './rental-checkout-page.html',
  styleUrl: './rental-checkout-page.scss',
})
export class RentalCheckoutPage implements OnInit {
  private readonly fb = inject(FormBuilder);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly financeApi = inject(FinanceApiService);
  private readonly rentalApi = inject(RentalApiService);
  private readonly session = inject(SessionService);
  private readonly store = inject(WorkspaceStoreService);

  readonly rental = signal<RentalOrder | null>(null);
  readonly wallet = signal<Wallet | null>(null);
  readonly payment = signal<Payment | null>(null);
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

  readonly topUpForm = this.fb.nonNullable.group({
    amount: [100000, [Validators.required, Validators.min(0.01), Validators.max(999999999999.99)]],
  });

  readonly shortfall = computed(() => {
    const rental = this.rental();
    const wallet = this.wallet();

    if (!rental) return 0;
    return Math.max(0, subtractMoney(rental.priceAmount, wallet?.balance || 0));
  });

  readonly paid = computed(() => this.paymentCompleted());

  readonly remainingBalance = computed(() => {
    const rental = this.rental();
    if (!rental) return 0;
    return Math.max(0, subtractMoney(this.wallet()?.balance || 0, rental.priceAmount));
  });

  ngOnInit(): void {
    const rentalId = this.route.snapshot.paramMap.get('id');

    if (!rentalId) {
      this.error.set('Pesanan tidak ditemukan.');
      this.loading.set(false);
      return;
    }

    this.load(rentalId);
  }

  retryLoad(): void {
    const rentalId = this.route.snapshot.paramMap.get('id');
    if (rentalId) this.load(rentalId);
  }

  topUp(): void {
    if (this.topUpForm.invalid || this.action() || this.paymentExpired()) {
      this.topUpForm.markAllAsTouched();
      return;
    }

    const amount = this.topUpForm.controls.amount.value;
    this.lastTopUpAmount.set(amount);
    this.action.set('TOP_UP');
    this.notice.set(null);
    this.error.set(null);

    if (this.session.mode() === 'demo') {
      this.wallet.set(
        this.store.topUpWallet(this.session.user(), {
          amount,
          currency: this.rental()?.currency || 'IDR',
          description: 'Top up untuk pembayaran sewa',
        }),
      );
      this.notice.set('Saldo berhasil ditambahkan.');
      this.topUpCompleted.set(true);
      this.action.set(null);
      return;
    }

    this.financeApi
      .topUp(amount, this.rental()?.currency || 'IDR', 'Top up untuk pembayaran sewa')
      .subscribe({
        next: (wallet) => {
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

    if (this.session.mode() === 'demo') {
      try {
        this.payment.set(this.store.payRentalOrder(this.session.user(), rental.id));
        this.rental.set(this.store.rentals().find((item) => item.id === rental.id) || rental);
        this.wallet.set(this.store.ensureWallet(this.session.user()));
        this.paymentModalOpen.set(false);
        this.paymentCompleted.set(true);
      } catch (error) {
        this.error.set(error instanceof Error ? error.message : 'Pembayaran belum berhasil.');
      } finally {
        this.action.set(null);
      }
      return;
    }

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
    if (this.action()) return;

    this.error.set(null);
    this.topUpCompleted.set(false);
    this.syncSuggestedAmount();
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

  setTopUpAmount(amount: number): void {
    this.topUpForm.controls.amount.setValue(Math.max(1, Math.round(amount)));
  }

  selectedTopUpAmount(): number {
    const amount = Number(this.topUpForm.controls.amount.value);
    return Number.isFinite(amount) ? Math.max(0, amount) : 0;
  }

  balanceAfterTopUp(): number {
    return subtractMoney(this.wallet()?.balance || 0, -this.selectedTopUpAmount());
  }

  balanceAfterTopUpAndPayment(): number {
    return Math.max(0, subtractMoney(this.balanceAfterTopUp(), this.rental()?.priceAmount || 0));
  }

  openPaymentConfirmation(): void {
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
    return reference.length > 12 ? reference.slice(-8).toUpperCase() : reference.toUpperCase();
  }

  paymentExpired(): boolean {
    const expiresAt = this.rental()?.paymentExpiresAt;
    if (!expiresAt) return false;

    const timestamp = Date.parse(expiresAt);
    return Number.isFinite(timestamp) && timestamp <= Date.now();
  }

  markListingImageBroken(imageUrl: string): void {
    this.brokenListingImageUrl.set(imageUrl);
  }

  useSuggestedTopUp(): void {
    this.topUpForm.controls.amount.setValue(this.suggestedTopUp());
  }

  private load(rentalId: string): void {
    this.loading.set(true);
    this.loadFailed.set(false);
    this.error.set(null);

    if (this.session.mode() === 'demo') {
      const rental = this.store.rentals().find((item) => item.id === rentalId) || null;
      this.rental.set(rental);

      if (rental && rental.status !== 'PENDING_PAYMENT') {
        this.loading.set(false);
        this.openTracking(rental.id);
        return;
      }

      if (rental && this.paymentExpired()) {
        this.loading.set(false);
        return;
      }

      this.wallet.set(this.store.ensureWallet(this.session.user()));
      this.syncSuggestedAmount();
      this.loading.set(false);
      return;
    }

    this.rentalApi.getRental(rentalId).subscribe({
      next: (rental) => {
        this.rental.set(rental);

        if (rental.status !== 'PENDING_PAYMENT') {
          this.loading.set(false);
          this.openTracking(rental.id);
          return;
        }

        if (this.paymentExpired()) {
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
        this.error.set(error?.error?.message || 'Checkout belum dapat dimuat.');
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
            balance: Math.max(0, subtractMoney(wallet.balance, rental.priceAmount)),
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

  private syncSuggestedAmount(): void {
    this.topUpForm.controls.amount.setValue(this.suggestedTopUp());
  }
}
