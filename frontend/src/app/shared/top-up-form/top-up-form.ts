import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  input,
  output,
  signal,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';

import { subtractMoney } from '../../core/money';
import { MoneyInputDirective } from '../money-input.directive';
import { MoneyPipe } from '../money.pipe';

export interface TopUpSubmission {
  amount: number;
  description: string;
}

const MAXIMUM_TOP_UP = 999_999_999_999.99;
const WALLET_PRESETS = [500_000, 1_000_000, 2_000_000];

// Shared top-up form for checkout, reverse-auction orders and the wallet page.
// With an amount due it starts at the rounded shortfall, offers no preset below it and shows
// what is left after paying; without one it is a plain wallet top-up.
@Component({
  selector: 'app-top-up-form',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ReactiveFormsModule, MoneyInputDirective, MoneyPipe],
  templateUrl: './top-up-form.html',
  styleUrl: './top-up-form.scss',
})
export class TopUpForm {
  readonly balance = input(0);
  readonly currency = input('IDR');
  readonly amountDue = input(0);
  readonly busy = input(false);
  readonly disabled = input(false);
  readonly inputId = input('top-up-amount');
  readonly submitLabel = input('Isi saldo');
  // Append the chosen amount to the submit label, for example "Konfirmasi isi saldo Rp550.000".
  readonly labelWithAmount = input(false);
  readonly cancelLabel = input<string | null>(null);
  readonly showDescription = input(false);
  readonly defaultDescription = input('Isi saldo wallet');
  // A parent may propose an amount, for example the shortfall of a selected bill.
  readonly suggestedAmount = input<number | null>(null);

  readonly submitted = output<TopUpSubmission>();
  readonly cancelled = output<void>();

  readonly amountControl = new FormControl<number | null>(null, [
    Validators.required,
    Validators.min(1),
    Validators.max(MAXIMUM_TOP_UP),
  ]);
  readonly descriptionControl = new FormControl('', { nonNullable: true });
  // The group makes (ngSubmit) work and keeps the native form from reloading the page.
  readonly form = new FormGroup({
    amount: this.amountControl,
    description: this.descriptionControl,
  });
  private readonly amountValue = toSignal(this.amountControl.valueChanges, { initialValue: null });
  readonly attempted = signal(false);

  readonly shortfall = computed(() =>
    Math.max(0, subtractMoney(this.amountDue(), this.balance() || 0)),
  );
  // Whole ten thousands, so the suggested amount is easy to read and still covers the bill.
  readonly minimum = computed(() =>
    this.shortfall() > 0 ? Math.ceil(this.shortfall() / 10_000) * 10_000 : 0,
  );
  readonly presets = computed(() => {
    const minimum = this.minimum();
    if (!this.amountDue()) return WALLET_PRESETS;
    return [...new Set([minimum, 500_000, 1_000_000].filter((amount) => amount >= minimum))];
  });
  readonly selectedAmount = computed(() => {
    const amount = Number(this.amountValue());
    return Number.isFinite(amount) ? Math.max(0, amount) : 0;
  });
  readonly balanceAfterTopUp = computed(() =>
    subtractMoney(this.balance() || 0, -this.selectedAmount()),
  );
  readonly stillShort = computed(() =>
    Math.max(0, subtractMoney(this.amountDue(), this.balanceAfterTopUp())),
  );
  readonly remainingAfterPayment = computed(() =>
    Math.max(0, subtractMoney(this.balanceAfterTopUp(), this.amountDue())),
  );
  readonly error = computed(() => {
    if (!this.attempted()) return null;
    if (this.amountControl.hasError('required') || this.amountControl.hasError('min'))
      return 'Masukkan nominal isi saldo.';
    if (this.amountControl.hasError('max')) return 'Nominal isi saldo terlalu besar.';
    if (this.stillShort() > 0) return 'Nominal isi saldo belum cukup untuk membayar pesanan ini.';
    return null;
  });

  constructor() {
    effect(() => {
      const suggested = this.suggestedAmount();
      const amount = suggested ?? (this.amountDue() ? this.minimum() : WALLET_PRESETS[1]);
      if (amount > 0) this.amountControl.setValue(amount);
    });
    effect(() => this.descriptionControl.setValue(this.defaultDescription()));
  }

  choose(amount: number): void {
    this.amountControl.setValue(amount);
    this.amountControl.markAsDirty();
  }

  submit(): void {
    this.attempted.set(true);
    if (this.busy() || this.disabled() || this.amountControl.invalid || this.stillShort() > 0)
      return;
    this.submitted.emit({
      amount: this.selectedAmount(),
      description: this.descriptionControl.value.trim() || this.defaultDescription(),
    });
    this.attempted.set(false);
  }
}
