import { CurrencyPipe, DatePipe, DecimalPipe } from '@angular/common';
import { Component, computed, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import {
  LucideArrowRight,
  LucideCalendarDays,
  LucideCheck,
  LucideClock3,
  LucideMapPin,
} from '@lucide/angular';

import { Auction, Bid, ServiceRequest, ServiceRequestStatus } from '../../../core/models';

@Component({
  selector: 'app-buyer-request-card',
  imports: [
    CurrencyPipe,
    DatePipe,
    DecimalPipe,
    RouterLink,
    LucideArrowRight,
    LucideCalendarDays,
    LucideCheck,
    LucideClock3,
    LucideMapPin,
  ],
  templateUrl: './buyer-request-card.html',
  styleUrls: ['./buyer-request-card.scss', './buyer-request-card-mobile.scss'],
})
export class BuyerRequestCard {
  readonly request = input.required<ServiceRequest>();
  readonly auction = input<Auction | null>(null);
  readonly bids = input<Bid[]>([]);

  readonly bestBid = computed(
    () =>
      [...this.bids()]
        .filter((bid) => ['ACTIVE', 'WINNING'].includes(bid.status))
        .sort((left, right) => left.amount - right.amount)[0] || null,
  );

  readonly activeBidCount = computed(
    () => this.bids().filter((bid) => bid.status === 'ACTIVE').length,
  );

  readonly selectedBid = computed(
    () => this.bids().find((bid) => bid.status === 'WINNING') || null,
  );

  readonly hasOrder = computed(() => Boolean(this.auction()?.order));

  readonly stateLabel = computed(() => {
    if (this.hasOrder()) return 'Seller dipilih';
    if (this.request().status === 'ON_AUCTION') return 'Menerima bid';
    return this.requestStatusLabel(this.request().status);
  });

  readonly actionLabel = computed(() => {
    if (this.hasOrder()) return 'Buka pesanan';
    if (this.request().status === 'DRAFT') return 'Lanjutkan draft';
    if (this.request().status === 'ON_AUCTION' && this.bids().length) return 'Bandingkan penawaran';
    return 'Lihat kebutuhan';
  });

  readonly actionRoute = computed(() => {
    const orderId = this.auction()?.order?.id;
    return orderId ? ['/orders', orderId] : ['/buyer/requests', this.request().id];
  });

  readonly actionAriaLabel = computed(() => `Lihat detail ${this.request().title}`);

  readonly stage = computed(() => {
    if (this.hasOrder() || this.request().status === 'CLOSED') return 4;
    if (this.request().status === 'ON_AUCTION') return 3;
    if (this.request().status === 'OPEN') return 2;
    return 1;
  });

  readonly progressLabel = computed(() => {
    const request = this.request();
    const auction = this.auction();

    if (auction?.order) return 'Pesanan menunggu pembayaran';
    if (request.status === 'CANCELLED') return 'Kebutuhan dibatalkan';
    if (request.status === 'CLOSED') return 'Pemilihan seller selesai';
    if (request.status === 'DRAFT') return 'Periksa lalu buka ke seller';
    if (auction?.status === 'DRAFT') return 'Lelang siap diterbitkan';
    if (request.status === 'ON_AUCTION') {
      return this.bids().length ? 'Bandingkan penawaran seller' : 'Menunggu penawaran seller';
    }
    return 'Siap membuat lelang balik';
  });

  requestStatusLabel(status: ServiceRequestStatus): string {
    const labels: Record<ServiceRequestStatus, string> = {
      DRAFT: 'Draft',
      OPEN: 'Terbuka',
      ON_AUCTION: 'Dalam lelang',
      CLOSED: 'Selesai',
      CANCELLED: 'Dibatalkan',
    };
    return labels[status];
  }
}
