import { Component, input, output } from '@angular/core';
import { AppModal } from '../../shared/modal/modal';
import { AppIcon } from '../../shared/icon/icon';
import { MoneyPipe } from '../../shared/money.pipe';
import { ButtonDirective } from '../../shared/button/button.directive';
import { PaymentSettlementTarget } from './admin-settlement-read-model';

@Component({
  selector: 'app-admin-payment-confirmation',
  imports: [AppModal, AppIcon, MoneyPipe, ButtonDirective],
  templateUrl: './admin-payment-confirmation.html',
  styleUrl: './admin-payment-confirmation.scss',
})
export class AdminPaymentConfirmation {
  readonly target = input.required<PaymentSettlementTarget>();
  readonly busy = input(false);
  readonly note = input('');
  readonly noteTouched = input(false);
  readonly noteError = input<string | null>(null);
  readonly error = input<string | null>(null);
  readonly noteChanged = output<Event>();
  readonly confirmed = output<void>();
  readonly dismissed = output<void>();
}
