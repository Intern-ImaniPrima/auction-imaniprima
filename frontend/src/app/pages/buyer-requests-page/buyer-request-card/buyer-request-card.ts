import { DatePipe } from '@angular/common';
import { Component, computed, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AppIcon } from '../../../shared/icon/icon';

import { Auction, Bid, ServiceRequest, ServiceRequestStatus } from '../../../core/models';
import { MoneyPipe } from '../../../shared/money.pipe';
import { BookingRangePipe } from '../../../shared/booking-range.pipe';
import { quantityRangeLabel } from '../../../core/rental-capacity';

@Component({
  selector: 'app-buyer-request-card',
  imports: [MoneyPipe, DatePipe, RouterLink, AppIcon, BookingRangePipe],
  templateUrl: './buyer-request-card.html',
  styleUrl: './buyer-request-card.scss',
})
export class BuyerRequestCard {
  readonly quantityRangeLabel = quantityRangeLabel;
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

  // A multi-Seller award shows the shared checkout instead of one order.
  readonly hasOrder = computed(() => Boolean(this.auction()?.order || this.auction()?.orderGroup));

  readonly orderStatus = computed(
    () => this.auction()?.orderGroup?.status || this.auction()?.order?.status || null,
  );

  readonly stateTone = computed(() => {
    const orderStatus = this.orderStatus();
    if (orderStatus === 'PENDING_PAYMENT') return 'attention';
    if (orderStatus === 'CANCELLED' || this.request().status === 'CANCELLED') return 'muted';
    if (orderStatus || this.request().status === 'CLOSED') return 'success';
    if (this.request().status === 'DRAFT') return 'muted';
    return 'info';
  });

  readonly stateLabel = computed(() => {
    const orderStatus = this.orderStatus();
    if (orderStatus === 'PENDING_PAYMENT') return 'Menunggu pembayaran';
    if (orderStatus === 'CONFIRMED') return 'Pesanan dikonfirmasi';
    if (orderStatus === 'COMPLETED') return 'Pesanan selesai';
    if (orderStatus === 'CANCELLED') return 'Pesanan dibatalkan';
    if (this.request().status === 'ON_AUCTION') return 'Menerima penawaran';
    return this.requestStatusLabel(this.request().status);
  });

  readonly actionLabel = computed(() => {
    if (this.auction()?.orderGroup && this.orderStatus() === 'PENDING_PAYMENT')
      return 'Bayar pesanan';
    if (this.hasOrder()) return 'Buka pesanan';
    if (this.request().status === 'DRAFT') return 'Lanjutkan draft';
    if (this.request().status === 'ON_AUCTION' && this.bids().length) return 'Bandingkan penawaran';
    return 'Lihat kebutuhan';
  });

  readonly actionRoute = computed(() => {
    const groupId = this.auction()?.orderGroup?.id;
    if (groupId) return ['/orders/groups', groupId];
    const orderId = this.auction()?.order?.id;
    return orderId ? ['/orders', orderId] : ['/buyer/requests', this.request().id];
  });

  readonly actionAriaLabel = computed(() => `${this.actionLabel()} ${this.request().title}`);

  readonly stage = computed(() => {
    if (this.hasOrder() || this.request().status === 'CLOSED') return 4;
    if (this.request().status === 'ON_AUCTION') return 3;
    if (this.request().status === 'OPEN') return 2;
    return 1;
  });

  readonly progressLabel = computed(() => {
    const request = this.request();
    const auction = this.auction();

    if (this.orderStatus() === 'PENDING_PAYMENT') return 'Pesanan menunggu pembayaran';
    if (this.orderStatus() === 'CONFIRMED')
      return 'Pesanan dikonfirmasi, menunggu pelaksanaan layanan';
    if (this.orderStatus() === 'COMPLETED') return 'Layanan selesai';
    if (this.orderStatus() === 'CANCELLED') return 'Pesanan dibatalkan';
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
      DRAFT: 'Draf',
      OPEN: 'Terbuka',
      ON_AUCTION: 'Dalam lelang',
      CLOSED: 'Penawaran ditutup',
      CANCELLED: 'Dibatalkan',
    };
    return labels[status];
  }
}
