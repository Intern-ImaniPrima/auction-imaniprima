import { DatePipe } from '@angular/common';
import { Component, input } from '@angular/core';
import { ReactiveFormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { AddressPicker } from '../../../shared/address-picker/address-picker';
import { BookingRangePipe } from '../../../shared/booking-range.pipe';
import { ButtonDirective } from '../../../shared/button/button.directive';
import { DateTimeField } from '../../../shared/date-time-field/date-time-field';
import { AppFeedback } from '../../../shared/feedback/feedback';
import { AppIcon } from '../../../shared/icon/icon';
import { MoneyInputDirective } from '../../../shared/money-input.directive';
import { MoneyPipe } from '../../../shared/money.pipe';
import type { BuyerRequestsPage } from '../buyer-requests-page';

@Component({
  selector: 'app-buyer-request-create-wizard',
  imports: [
    AddressPicker,
    AppFeedback,
    AppIcon,
    BookingRangePipe,
    ButtonDirective,
    DatePipe,
    DateTimeField,
    MoneyInputDirective,
    MoneyPipe,
    ReactiveFormsModule,
    RouterLink,
  ],
  templateUrl: './buyer-request-create-wizard.html',
  styleUrls: ['./buyer-request-create-wizard.scss'],
})
export class BuyerRequestCreateWizard {
  readonly vm = input.required<BuyerRequestsPage>();
}
