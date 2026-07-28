import { DatePipe, DecimalPipe } from '@angular/common';
import { Component, computed, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { LucideArrowRight, LucideMapPin } from '@lucide/angular';

import { Auction, Bid, ServiceRequest, ServiceRequestStatus } from '../../../core/models';

@Component({
  selector: 'app-buyer-request-card',
  imports: [DatePipe, DecimalPipe, RouterLink, LucideArrowRight, LucideMapPin],
  templateUrl: './buyer-request-card.html',
  styleUrl: './buyer-request-card.scss',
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
