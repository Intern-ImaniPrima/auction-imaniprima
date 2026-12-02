import { DatePipe } from '@angular/common';
import { Component, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { BookingRangePipe } from '../../../shared/booking-range.pipe';
import { ButtonDirective } from '../../../shared/button/button.directive';
import { AppIcon } from '../../../shared/icon/icon';
import { MoneyPipe } from '../../../shared/money.pipe';
import { Spinner } from '../../../shared/spinner/spinner';
import type { BuyerRequestsPage } from '../buyer-requests-page';

@Component({
  selector: 'app-buyer-request-detail-view',
  imports: [AppIcon, BookingRangePipe, ButtonDirective, DatePipe, MoneyPipe, RouterLink, Spinner],
  templateUrl: './buyer-request-detail-view.html',
  styleUrls: ['./buyer-request-detail-view.scss'],
})
export class BuyerRequestDetailView {
  readonly vm = input.required<BuyerRequestsPage>();
}
