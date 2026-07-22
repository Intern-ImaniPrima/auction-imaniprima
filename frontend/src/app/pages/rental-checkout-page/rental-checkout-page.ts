import { DatePipe, DecimalPipe } from '@angular/common';
import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import {
  LucideArrowRight,
  LucideCalendarDays,
  LucideCheckCircle2,
  LucideChevronLeft,
  LucideClock3,
  LucideCreditCard,
  LucidePlus,
  LucideReceiptText,
  LucideShieldCheck,
  LucideUserRound,
  LucideWalletCards,
} from '@lucide/angular';
import { forkJoin } from 'rxjs';

import { FinanceApiService } from '../../core/finance-api.service';
import { listingImageUrl } from '../../core/listing-media';
import { Payment, RentalOrder, Wallet } from '../../core/models';
import { RentalApiService } from '../../core/rental-api.service';
import { SessionService } from '../../core/session.service';
import { WorkspaceStoreService } from '../../core/workspace-store.service';
import { RentalFlowSteps } from '../../shared/rental-flow-steps/rental-flow-steps';

@Component({
  selector: 'app-rental-checkout-page',
  imports: [
    DatePipe,
    DecimalPipe,
    ReactiveFormsModule,
    RouterLink,
    LucideArrowRight,
    LucideCalendarDays,
    LucideCheckCircle2,
    LucideChevronLeft,
    LucideClock3,
    LucideCreditCard,
    LucidePlus,
    LucideReceiptText,
    LucideShieldCheck,
    LucideUserRound,
    LucideWalletCards,
    RentalFlowSteps,
  ],
  templateUrl: './rental-checkout-page.html',
  styleUrl: './rental-checkout-page.scss',
})
export class RentalCheckoutPage implements OnInit {
  private readonly fb = inject(FormBuilder);
  private readonly route = inject(ActivatedRoute);
  private readonly financeApi = inject(FinanceApiService);
  private readonly rentalApi = inject(RentalApiService);
  private readonly session = inject(SessionService);
  private readonly store = inject(WorkspaceStoreService);

  readonly rental = signal<RentalOrder | null>(null);
  readonly wallet = signal<Wallet | null>(null);
  readonly payment = signal<Payment | null>(null);
  readonly loading = signal(true);
  readonly action = signal<'TOP_UP' | 'PAY' | null>(null);
  readonly notice = signal<string | null>(null);
  readonly error = signal<string | null>(null);
  readonly listingImageUrl = listingImageUrl;

  readonly topUpForm = this.fb.nonNullable.group({
    amount: [100000, [Validators.required, Validators.min(1)]],
  });

  readonly shortfall = computed(() => {
    const rental = this.rental();
    const wallet = this.wallet();

    if (!rental) return 0;
    return Math.max(0, rental.priceAmount - (wallet?.balance || 0));
  });

  readonly paid = computed(() => {
    const rental = this.rental();
    return (
      Boolean(this.payment()) || rental?.status === 'CONFIRMED' || rental?.status === 'COMPLETED'
    );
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

  topUp(): void {
    if (this.topUpForm.invalid || this.action()) {
      this.topUpForm.markAllAsTouched();
      return;
    }

    const amount = this.topUpForm.controls.amount.value;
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
      this.notice.set('Saldo simulasi berhasil ditambahkan.');
      this.action.set(null);
      return;
    }

    this.financeApi
      .topUp(amount, this.rental()?.currency || 'IDR', 'Top up untuk pembayaran sewa')
      .subscribe({
        next: (wallet) => {
          this.wallet.set(wallet);
          this.notice.set('Saldo simulasi berhasil ditambahkan.');
          this.action.set(null);
        },
        error: (error) => {
          this.error.set(error?.error?.message || 'Top-up simulasi belum berhasil.');
          this.action.set(null);
        },
      });
  }

  pay(): void {
    const rental = this.rental();

    if (!rental || rental.status !== 'PENDING_PAYMENT' || this.shortfall() > 0 || this.action()) {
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
      } catch (error) {
        this.error.set(
          error instanceof Error ? error.message : 'Pembayaran simulasi belum berhasil.',
        );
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

  private load(rentalId: string): void {
    if (this.session.mode() === 'demo') {
      const rental = this.store.rentals().find((item) => item.id === rentalId) || null;
      this.rental.set(rental);
      this.wallet.set(this.store.ensureWallet(this.session.user()));
      this.syncSuggestedAmount();
      this.loading.set(false);
      return;
    }

    forkJoin({
      rental: this.rentalApi.getRental(rentalId),
      wallet: this.financeApi.getWallet(),
    }).subscribe({
      next: ({ rental, wallet }) => {
        this.rental.set(rental);
        this.wallet.set(wallet);
        this.syncSuggestedAmount();
        this.loading.set(false);
      },
      error: (error) => {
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
      },
      error: () => {
        this.notice.set('Pembayaran berhasil. Status terbaru dapat dilihat pada halaman Pesanan.');
        this.action.set(null);
      },
    });
  }

  private syncSuggestedAmount(): void {
    this.topUpForm.controls.amount.setValue(this.suggestedTopUp());
  }
}
