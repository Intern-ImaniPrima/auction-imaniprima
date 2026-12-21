import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, provideRouter } from '@angular/router';
import { Subject, of, throwError } from 'rxjs';

import { MarketApiService } from '../../core/market-api.service';
import { Asset, Auction, Availability, Bid, Notification, RoleName, User } from '../../core/models';
import { NotificationRealtimeService } from '../../core/notification-realtime.service';
import { SellerApiService } from '../../core/seller-api.service';
import { SessionService } from '../../core/session.service';
import { AuctionDetailPage } from './auction-detail-page';

const BUYER: User = {
  id: 'buyer-1',
  name: 'Buyer Operasional',
  email: 'buyer@example.test',
  verificationStatus: 'VERIFIED',
  status: 'ACTIVE',
  roles: ['BUYER'],
};

const SELLER: User = {
  id: 'seller-1',
  name: 'PT Kurir Prioritas',
  email: 'seller@example.test',
  verificationStatus: 'VERIFIED',
  status: 'ACTIVE',
  roles: ['VENDOR'],
};

const AUCTION: Auction = {
  id: 'auction-1',
  creatorId: BUYER.id,
  serviceRequestId: 'request-1',
  title: 'Lelang distribusi dokumen regional',
  description: 'Mencari seller dengan kapasitas dan jadwal terbaik.',
  auctionType: 'REVERSE',
  status: 'OPEN',
  startAt: '2020-07-27T01:00:00.000Z',
  endAt: '2099-07-31T01:00:00.000Z',
  startingPrice: 500000,
  bidStepAmount: 10000,
  currency: 'IDR',
  creator: BUYER,
  serviceRequest: {
    id: 'request-1',
    buyerId: BUYER.id,
    categoryId: 'category-1',
    requestType: 'OTHER',
    title: 'Distribusi dokumen regional',
    description: 'Distribusi dokumen untuk kantor cabang.',
    originLocation: 'Jakarta',
    destinationLocation: 'Bandung',
    startAt: '2099-08-01T01:00:00.000Z',
    endAt: '2099-08-01T09:00:00.000Z',
    maxBudget: 500000,
    currency: 'IDR',
    status: 'ON_AUCTION',
    createdAt: '2026-07-27T01:00:00.000Z',
    buyer: BUYER,
    category: {
      id: 'category-1',
      name: 'Layanan Logistik',
      slug: 'layanan-logistik',
      status: 'ACTIVE',
    },
    requestedAttributeValues: [],
  },
};

const BEST_BID: Bid = {
  id: 'bid-1',
  auctionId: AUCTION.id,
  bidderId: SELLER.id,
  assetId: 'asset-1',
  amount: 420000,
  currency: 'IDR',
  status: 'ACTIVE',
  notes: 'Termasuk penanganan prioritas.',
  submittedAt: '2026-07-27T02:00:00.000Z',
  bidder: SELLER,
  asset: {
    id: 'asset-1',
    ownerId: SELLER.id,
    categoryId: 'category-1',
    name: 'Kurir Dokumen Prioritas',
    assetType: 'OTHER',
    status: 'ACTIVE',
    baseLocation: 'Jakarta',
  },
};

const SECOND_BID: Bid = {
  ...BEST_BID,
  id: 'bid-2',
  bidderId: 'seller-2',
  amount: 460000,
  bidder: {
    id: 'seller-2',
    name: 'Seller Alternatif',
    email: 'seller2@example.test',
    verificationStatus: 'VERIFIED',
  },
};

const SELLER_ASSET: Asset = {
  id: 'asset-1',
  ownerId: SELLER.id,
  categoryId: 'category-1',
  name: 'Kurir Dokumen Prioritas',
  assetType: 'OTHER',
  status: 'ACTIVE',
  baseLocation: 'Jakarta',
  createdAt: '2026-07-27T01:00:00.000Z',
  attributeValues: [],
};

const AVAILABILITY: Availability = {
  id: 'availability-1',
  assetId: SELLER_ASSET.id,
  status: 'AVAILABLE',
  startAt: '2099-08-01T00:00:00.000Z',
  endAt: '2099-08-01T10:00:00.000Z',
  priceAmount: 500000,
  currency: 'IDR',
};

async function render(user: User, bids: Bid[], auction: Auction = AUCTION) {
  const marketApi = {
    getAuction: jest.fn<MarketApiService['getAuction']>(),
    listAllAuctionBids: jest.fn<MarketApiService['listAllAuctionBids']>(),
    createBid: jest.fn<MarketApiService['createBid']>(),
    withdrawBid: jest.fn<MarketApiService['withdrawBid']>(),
    selectAuctionWinner: jest.fn<MarketApiService['selectAuctionWinner']>(),
    publishAuction: jest.fn<MarketApiService['publishAuction']>(),
    cancelAuction: jest.fn<MarketApiService['cancelAuction']>(),
  };
  const sellerApi = {
    listBidResources: jest.fn<SellerApiService['listBidResources']>(),
    listCalendarSlots: jest.fn<SellerApiService['listCalendarSlots']>(),
  };
  marketApi.getAuction.mockReturnValue(of(auction));
  marketApi.listAllAuctionBids.mockReturnValue(of(bids));
  marketApi.createBid.mockReturnValue(of(BEST_BID));
  marketApi.selectAuctionWinner.mockReturnValue(
    of({
      ...AUCTION,
      status: 'CLOSED',
      order: {
        id: 'order-1',
        orderType: 'REVERSE_AUCTION',
        winningBidId: BEST_BID.id,
        buyerId: BUYER.id,
        vendorId: SELLER.id,
        amount: BEST_BID.amount,
        currency: BEST_BID.currency,
        status: 'PENDING_PAYMENT',
        createdAt: '2026-07-27T03:00:00.000Z',
      },
    }),
  );
  sellerApi.listBidResources.mockReturnValue(of([SELLER_ASSET]));
  sellerApi.listCalendarSlots.mockReturnValue(of([AVAILABILITY]));

  const session = {
    mode: signal<'api'>('api'),
    user: signal(user),
    hasRole: (role: RoleName) => user.roles.includes(role),
  };

  await TestBed.configureTestingModule({
    imports: [AuctionDetailPage],
    providers: [
      provideRouter([]),
      {
        provide: ActivatedRoute,
        useValue: { snapshot: { paramMap: { get: () => AUCTION.id }, data: {} } },
      },
      { provide: MarketApiService, useValue: marketApi },
      { provide: SellerApiService, useValue: sellerApi },
      {
        provide: NotificationRealtimeService,
        useValue: {
          connected: signal(false),
          latestNotification: signal<Notification | null>(null),
        },
      },
      { provide: SessionService, useValue: session },
    ],
  }).compileComponents();

  const fixture = TestBed.createComponent(AuctionDetailPage);
  fixture.detectChanges();
  Object.assign(fixture.nativeElement.querySelector('dialog'), {
    showModal: jest.fn(),
    close: jest.fn(),
  });
  return { fixture, marketApi, sellerApi };
}

describe('AuctionDetailPage', () => {
  it('explains insufficient single-Seller stock instead of presenting a reversed unit range', async () => {
    const auction: Auction = {
      ...AUCTION,
      serviceRequest: {
        ...AUCTION.serviceRequest!,
        quantity: 6,
        maxQuantity: 8,
        fulfillmentMode: 'SINGLE_SELLER',
      },
    };
    const { fixture } = await render(SELLER, [], auction);
    const component = fixture.componentInstance;
    component.assets.set([{ ...SELLER_ASSET, totalQuantity: 2 }]);
    component.bidForm.patchValue({ assetId: SELLER_ASSET.id, quantity: 1 });
    expect(component.quantityError()).toContain('minimal 6 unit');
    expect(component.quantityError()).not.toContain('sampai 2');
  });

  it('allows partial quantity when the Buyer explicitly chooses multiple Sellers', async () => {
    const auction: Auction = {
      ...AUCTION,
      serviceRequest: { ...AUCTION.serviceRequest!, quantity: 6, fulfillmentMode: 'MULTI_SELLER' },
    };
    const { fixture } = await render(SELLER, [], auction);
    const component = fixture.componentInstance;
    component.assets.set([{ ...SELLER_ASSET, totalQuantity: 2 }]);
    component.bidForm.patchValue({ assetId: SELLER_ASSET.id, quantity: 2 });
    expect(component.quantityError()).toBeNull();
  });
  it('catches up on a legacy winner event before the newly created order ID is known locally', async () => {
    const { fixture, marketApi } = await render(SELLER, [BEST_BID]);
    const before = marketApi.getAuction.mock.calls.length;
    TestBed.inject(NotificationRealtimeService).latestNotification.set({
      id: 'award-new-order',
      type: 'AUCTION_WINNER_SELECTED',
      referenceType: 'REVERSE_AUCTION',
      referenceId: 'unknown-new-order',
    } as Notification);
    fixture.detectChanges();
    expect(marketApi.getAuction).toHaveBeenCalledTimes(before + 1);
  });
  it('does not consume the same notification again when its asynchronous refresh replaces the room', async () => {
    const { fixture, marketApi } = await render(SELLER, [BEST_BID]);
    const response = new Subject<Auction>();
    marketApi.getAuction.mockReturnValue(response);
    const before = marketApi.getAuction.mock.calls.length;
    TestBed.inject(NotificationRealtimeService).latestNotification.set({
      id: 'notification-once',
      type: 'BID_SUBMITTED',
      referenceType: 'BID',
      referenceId: BEST_BID.id,
    } as Notification);
    fixture.detectChanges();
    expect(marketApi.getAuction).toHaveBeenCalledTimes(before + 1);
    response.next({ ...AUCTION });
    response.complete();
    fixture.detectChanges();
    fixture.detectChanges();
    expect(marketApi.getAuction).toHaveBeenCalledTimes(before + 1);
  });
  it('refreshes an already open Seller room when its assigned auction order is paid', async () => {
    const order = {
      id: 'paid-order',
      buyerId: BUYER.id,
      vendorId: SELLER.id,
      amount: 420000,
      currency: 'IDR',
      status: 'PENDING_PAYMENT',
      orderType: 'REVERSE_AUCTION',
    } as NonNullable<Auction['order']>;
    const { fixture, marketApi } = await render(SELLER, [BEST_BID], {
      ...AUCTION,
      status: 'CLOSED',
      order,
    });
    const previousCalls = marketApi.getAuction.mock.calls.length;
    marketApi.getAuction.mockReturnValue(
      of({ ...AUCTION, status: 'CLOSED', order: { ...order, status: 'CONFIRMED' } }),
    );
    TestBed.inject(NotificationRealtimeService).latestNotification.set({
      id: 'notification-paid',
      type: 'PAYMENT_SUCCEEDED',
      referenceType: 'AUCTION_ORDER',
      referenceId: order.id,
    } as Notification);
    fixture.detectChanges();
    expect(marketApi.getAuction.mock.calls.length).toBeGreaterThan(previousCalls);
    expect(fixture.componentInstance.auction()?.order?.status).toBe('CONFIRMED');
  });
  it('uses the catalog schedule calculation only after an explicit seller choice', async () => {
    const { fixture } = await render(SELLER, []);
    const component = fixture.componentInstance;
    component.assets.set([
      {
        ...SELLER_ASSET,
        metadata: { rentalPricing: { unitPriceAmount: 50000, currency: 'IDR' } },
        category: { ...AUCTION.serviceRequest!.category!, durationUnit: 'hour' },
      },
    ]);
    component.openBid();
    component.bidForm.controls.amount.setValue(123456);
    fixture.detectChanges();
    expect(component.referencePrice()?.amount).toBe(400000);
    expect(component.bidForm.controls.amount.value).toBe(123456);
    component.bidForm.controls.confirmed.setValue(true);
    component.useReferencePrice();
    expect(component.bidForm.controls.amount.value).toBe(400000);
    expect(component.bidForm.controls.confirmed.value).toBe(false);
    component.bidForm.patchValue({
      alternativeTime: true,
      offeredStartAt: '2099-08-02T09:00',
      offeredEndAt: '2099-08-02T12:00',
    });
    fixture.detectChanges();
    expect(component.offerDuration()).toBe('3 jam');
    expect(component.referencePrice()?.amount).toBe(150000);
    expect(component.bidForm.controls.amount.value).toBe(400000);
  });

  it('cannot apply a reference price exceeding the budget or using another currency', async () => {
    const { fixture } = await render(SELLER, []);
    const component = fixture.componentInstance;
    const priced = {
      ...SELLER_ASSET,
      metadata: { rentalPricing: { unitPriceAmount: 800000, currency: 'IDR' } },
      category: { ...AUCTION.serviceRequest!.category!, durationUnit: 'hour' },
    };
    component.assets.set([priced]);
    component.openBid();
    component.bidForm.controls.amount.setValue(123456);
    fixture.detectChanges();
    expect(component.referenceExceedsBudget()).toBe(true);
    component.useReferencePrice();
    expect(component.bidForm.controls.amount.value).toBe(123456);
    component.assets.set([
      { ...priced, metadata: { rentalPricing: { unitPriceAmount: 1, currency: 'USD' } } },
    ]);
    expect(component.referencePrice()).toBeNull();
  });
  it('allows preparing a proposal without public listings, but cannot send without a resource', async () => {
    const { fixture, marketApi } = await render(SELLER, []);
    const component = fixture.componentInstance;
    component.assets.set([]);
    component.openBid();
    fixture.detectChanges();
    expect(component.showBidForm()).toBe(true);
    expect(fixture.nativeElement.textContent).toContain('Buat produk baru');
    component.submitBid();
    expect(marketApi.createBid).not.toHaveBeenCalled();
  });

  it('uses internal inventory and checks conflicts against the offered, not requested, interval', async () => {
    const { fixture, marketApi } = await render(SELLER, []);
    const component = fixture.componentInstance;
    component.assets.set([{ ...SELLER_ASSET, status: 'INVENTORY' }]);
    component.availabilityByAsset.set({
      [SELLER_ASSET.id]: [{ ...AVAILABILITY, status: 'RESERVED' }],
    });
    component.openBid();
    fixture.detectChanges();
    expect(component.eligibleMatches()).toHaveLength(1);
    expect(component.scheduleError()).toContain('sudah dipesan');
    component.bidForm.patchValue({
      alternativeTime: true,
      amount: 200000,
      offeredStartAt: '2099-08-02T09:17',
      offeredEndAt: '2099-08-02T17:30',
      confirmed: true,
    });
    fixture.detectChanges();
    expect(component.scheduleError()).toBeNull();
    component.submitBid();
    expect(marketApi.createBid).toHaveBeenCalledWith(
      expect.objectContaining({
        assetId: SELLER_ASSET.id,
        offeredStartAt: '2099-08-02T02:17:00.000Z',
        offeredEndAt: '2099-08-02T10:30:00.000Z',
      }),
    );
  });

  it('does not treat one reserved pooled unit as an exclusive blackout, but still rejects blocked time', async () => {
    const { fixture } = await render(SELLER, []);
    const component = fixture.componentInstance;
    component.assets.set([{ ...SELLER_ASSET, totalQuantity: 7 }]);
    component.availabilityByAsset.set({
      [SELLER_ASSET.id]: [{ ...AVAILABILITY, status: 'RESERVED', quantity: 1 }],
    });
    component.openBid();
    expect(component.scheduleError()).toBeNull();
    component.availabilityByAsset.set({
      [SELLER_ASSET.id]: [{ ...AVAILABILITY, status: 'BLOCKED' }],
    });
    expect(component.scheduleError()).not.toBeNull();
  });

  it('restores quantity, per-unit price, notes and alternative dates when revising an offer', async () => {
    const current: Bid = {
      ...BEST_BID,
      quantity: 3,
      priceBasis: 'PER_UNIT',
      unitOfferAmount: 120000,
      amount: 360000,
      offeredStartAt: '2099-08-02T02:00:00.000Z',
      offeredEndAt: '2099-08-02T05:00:00.000Z',
    };
    const { fixture } = await render(SELLER, [current], {
      ...AUCTION,
      serviceRequest: { ...AUCTION.serviceRequest!, fulfillmentMode: 'MULTI_SELLER', quantity: 5 },
    });
    const component = fixture.componentInstance;
    component.assets.set([{ ...SELLER_ASSET, totalQuantity: 7 }]);
    component.openBid();
    expect(component.bidForm.getRawValue()).toEqual(
      expect.objectContaining({
        quantity: 3,
        priceBasis: 'PER_UNIT',
        amount: 120000,
        notes: current.notes,
        alternativeTime: true,
        offeredStartAt: '2099-08-02T09:00',
        offeredEndAt: '2099-08-02T12:00',
      }),
    );
  });

  it('blocks dates before the deadline and expired default service schedules', async () => {
    const { fixture, marketApi } = await render(SELLER, []);
    const component = fixture.componentInstance;
    component.openBid();
    component.bidForm.patchValue({
      alternativeTime: true,
      offeredStartAt: '2099-07-30T09:00',
      offeredEndAt: '2099-07-30T17:00',
      confirmed: true,
    });
    fixture.detectChanges();
    expect(component.scheduleError()).toContain('batas akhir');
    component.submitBid();
    expect(marketApi.createBid).not.toHaveBeenCalled();
    component.bidForm.patchValue({ alternativeTime: false });
    component.now.set(Date.parse('2099-08-01T02:00:00Z'));
    fixture.detectChanges();
    expect(component.scheduleError()).toContain('masa mendatang');
    expect(component.bidScheduleFuture(BEST_BID)).toBe(false);
  });
  afterEach(() => {
    TestBed.resetTestingModule();
    jest.useRealTimers();
  });

  it('refreshes due scheduled auctions without reload, overlapping requests or permanent failure', async () => {
    const { fixture, marketApi } = await render(SELLER, []);
    jest.useFakeTimers();
    fixture.destroy();
    const live = TestBed.createComponent(AuctionDetailPage);
    marketApi.getAuction.mockReturnValue(of({ ...AUCTION, status: 'SCHEDULED' }));
    live.detectChanges();
    const initialCalls = marketApi.getAuction.mock.calls.length;
    const pending = new Subject<Auction>();
    marketApi.getAuction.mockReturnValue(pending);
    jest.advanceTimersByTime(15000);
    expect(marketApi.getAuction).toHaveBeenCalledTimes(initialCalls + 1);
    pending.error(new Error('Temporary outage'));
    marketApi.getAuction.mockReturnValue(of(AUCTION));
    jest.advanceTimersByTime(5000);
    expect(live.componentInstance.auction()?.status).toBe('OPEN');
    const callsAfterOpen = marketApi.getAuction.mock.calls.length;
    jest.advanceTimersByTime(20000);
    expect(marketApi.getAuction).toHaveBeenCalledTimes(callsAfterOpen);
    expect(live.componentInstance.canSubmitBid()).toBe(true);
    live.destroy();
  });

  it('lets the buyer compare bids and select a winning seller', async () => {
    const { fixture, marketApi, sellerApi } = await render(BUYER, [SECOND_BID, BEST_BID]);
    const component = fixture.componentInstance;

    expect(component.sortedBids().map((bid) => bid.id)).toEqual([BEST_BID.id, SECOND_BID.id]);
    expect(component.canSelectWinner()).toBe(true);
    expect(sellerApi.listBidResources).not.toHaveBeenCalled();
    expect(fixture.nativeElement.textContent).toContain('Perbandingan seller');
    expect(component.savingsFromBudget(BEST_BID)).toBe(80000);

    component.requestWinner(BEST_BID.id);
    component.selectWinner(BEST_BID);
    fixture.detectChanges();

    expect(marketApi.selectAuctionWinner).toHaveBeenCalledTimes(1);
    expect(marketApi.selectAuctionWinner).toHaveBeenCalledWith(AUCTION.id, BEST_BID.id);
    expect(component.winningBid()?.id).toBe(BEST_BID.id);
    expect(fixture.nativeElement.textContent).toContain('Buka pesanan');
  });

  it('loads matching seller supply and submits a bid with the selected produk', async () => {
    const { fixture, marketApi, sellerApi } = await render(SELLER, []);
    const component = fixture.componentInstance;

    expect(sellerApi.listBidResources).toHaveBeenCalled();
    expect(sellerApi.listCalendarSlots).toHaveBeenCalledTimes(1);
    expect(sellerApi.listCalendarSlots).toHaveBeenCalledWith(SELLER_ASSET.id);
    expect(component.eligibleMatches()).toHaveLength(1);
    expect(fixture.nativeElement.textContent).toContain('Penawaran Anda');

    component.openBid();
    expect(component.bidForm.controls.amount.value).toBeNull();
    component.bidForm.controls.amount.setValue(200000);
    component.bidForm.controls.confirmed.setValue(true);
    component.submitBid();

    expect(marketApi.createBid).toHaveBeenCalledTimes(1);
    expect(marketApi.createBid).toHaveBeenCalledWith({
      auctionId: AUCTION.id,
      assetId: SELLER_ASSET.id,
      amount: 200000,
      quantity: 1,
      currency: AUCTION.currency,
      notes: undefined,
    });
    expect(component.bids()).toHaveLength(1);
    expect(component.notice()).toBe('Penawaran berhasil dikirim kepada buyer.');
  });

  it('does not let a seller bid on an older request without a category', async () => {
    const uncategorized: Auction = {
      ...AUCTION,
      serviceRequest: { ...AUCTION.serviceRequest!, categoryId: null, category: null },
    };
    const { fixture, marketApi } = await render(SELLER, [], uncategorized);
    const component = fixture.componentInstance;

    expect(component.requestNeedsCategory()).toBe(true);
    expect(component.canSubmitBid()).toBe(false);
    expect(component.eligibleMatches()).toHaveLength(0);
    expect(fixture.nativeElement.textContent).toContain('Kebutuhan ini belum memiliki kategori');
    expect(fixture.nativeElement.textContent).toContain('Tanpa kategori');

    component.openBid();

    expect(component.error()).toContain('belum memiliki kategori');
    expect(marketApi.createBid).not.toHaveBeenCalled();
  });

  it('keeps load failures distinct from an invalid auction and can retry', async () => {
    const { fixture, marketApi } = await render(BUYER, [BEST_BID]);
    const component = fixture.componentInstance;
    marketApi.getAuction.mockReturnValue(
      throwError(() => ({ error: { message: 'Ruang lelang sedang tidak tersedia.' } })),
    );

    component.load();
    fixture.detectChanges();

    expect(component.loadFailed()).toBe(true);
    expect(fixture.nativeElement.textContent).toContain('Ruang lelang belum dapat dimuat');
    expect(fixture.nativeElement.textContent).not.toContain('Lelang tidak dapat ditampilkan');

    marketApi.getAuction.mockReturnValue(of(AUCTION));
    fixture.nativeElement.querySelector('.load-failure button').click();
    fixture.detectChanges();

    expect(component.loadFailed()).toBe(false);
    expect(component.auction()?.id).toBe(AUCTION.id);
    expect(fixture.nativeElement.textContent).toContain(AUCTION.serviceRequest!.title);
  });
});
