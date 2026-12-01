import { beforeEach, describe, expect, it } from '@jest/globals';
import { BookingRangePipe } from '../../../shared/booking-range.pipe';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';

import { Auction, Bid, ServiceRequest } from '../../../core/models';
import { BuyerRequestCard } from './buyer-request-card';

const REQUEST: ServiceRequest = {
  id: 'request-1',
  buyerId: 'buyer-1',
  requestType: 'OTHER',
  title: 'Distribusi dokumen regional',
  description: 'Pengiriman dokumen pada hari yang sama.',
  originLocation: 'Jakarta Selatan',
  destinationLocation: 'Jakarta Pusat',
  startAt: '2026-07-28T09:00:00.000Z',
  endAt: '2026-07-28T17:00:00.000Z',
  maxBudget: 500000,
  currency: 'IDR',
  status: 'DRAFT',
  createdAt: '2026-07-22T09:00:00.000Z',
};

const AUCTION: Auction = {
  id: 'auction-1',
  creatorId: 'buyer-1',
  serviceRequestId: REQUEST.id,
  title: 'Lelang balik dokumen regional',
  auctionType: 'REVERSE',
  status: 'OPEN',
  startAt: '2026-07-22T09:00:00.000Z',
  endAt: '2026-07-24T09:00:00.000Z',
  startingPrice: 500000,
  currency: 'IDR',
};

function bid(id: string, amount: number, status: Bid['status']): Bid {
  return {
    id,
    auctionId: AUCTION.id,
    bidderId: `seller-${id}`,
    amount,
    currency: 'IDR',
    status,
    submittedAt: '2026-07-22T10:00:00.000Z',
  };
}

describe('BuyerRequestCard', () => {
  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [BuyerRequestCard],
      providers: [provideRouter([])],
    }).compileComponents();
  });

  it('shows the lowest eligible bid and links to the request detail', () => {
    const fixture = TestBed.createComponent(BuyerRequestCard);
    fixture.componentRef.setInput('request', { ...REQUEST, status: 'ON_AUCTION' });
    fixture.componentRef.setInput('auction', AUCTION);
    fixture.componentRef.setInput('bids', [
      bid('rejected', 390000, 'REJECTED'),
      bid('higher', 460000, 'ACTIVE'),
      bid('best', 420000, 'ACTIVE'),
    ]);
    fixture.detectChanges();

    expect(fixture.componentInstance.bestBid()?.amount).toBe(420000);
    expect(fixture.componentInstance.progressLabel()).toBe('Bandingkan penawaran seller');
    expect(fixture.nativeElement.querySelector('a')?.getAttribute('href')).toBe(
      '/buyer/requests/request-1',
    );
  });

  it('guides a draft request to review before publishing', () => {
    const fixture = TestBed.createComponent(BuyerRequestCard);
    fixture.componentRef.setInput('request', REQUEST);
    fixture.detectChanges();

    expect(fixture.componentInstance.bestBid()).toBeNull();
    expect(fixture.componentInstance.progressLabel()).toBe('Periksa lalu buka ke seller');
  });

  it('gives an empty offer state its own treatment without changing the detail action', () => {
    const fixture = TestBed.createComponent(BuyerRequestCard);
    fixture.componentRef.setInput('request', {
      ...REQUEST,
      status: 'ON_AUCTION',
      maxBudget: 9000000,
    });
    fixture.detectChanges();

    const card = fixture.nativeElement as HTMLElement;
    expect(card.querySelector('.offer-summary.is-empty strong')?.textContent).toContain(
      'Belum ada penawaran',
    );
    expect(card.querySelector('.requirement-budget dt')?.textContent).toContain(
      'Anggaran maksimum',
    );
    expect(card.querySelector('.requirement-budget dd')?.textContent).toContain('9');
    expect(card.querySelector('.request-detail-link')?.getAttribute('href')).toBe(
      '/buyer/requests/request-1',
    );
  });

  it('includes the end date when a requested schedule crosses midnight', () => {
    const fixture = TestBed.createComponent(BuyerRequestCard);
    const endAt = '2026-07-30T09:00:00.000Z';
    fixture.componentRef.setInput('request', { ...REQUEST, endAt });
    fixture.detectChanges();

    // Same range format as everywhere else: "29 Jul 2026, 08.00 - 30 Jul 2026, 16.00 WIB".
    expect(fixture.nativeElement.querySelector('.schedule-fact dd')?.textContent).toContain(
      new BookingRangePipe().transform(REQUEST.startAt, endAt),
    );
  });
});
