import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, provideRouter } from '@angular/router';
import { of, throwError } from 'rxjs';

import { MarketApiService } from '../../core/market-api.service';
import { Asset, Auction, Availability, Bid, Notification, RoleName, User } from '../../core/models';
import { NotificationRealtimeService } from '../../core/notification-realtime.service';
import { SellerApiService } from '../../core/seller-api.service';
import { SessionService } from '../../core/session.service';
import { WorkspaceStoreService } from '../../core/workspace-store.service';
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

function pageResult<T>(items: T[]) {
  return {
    items,
    meta: { page: 1, limit: 50, total: items.length, totalPages: items.length ? 1 : 0 },
  };
}

async function render(user: User, bids: Bid[]) {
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
    listMyListings: jest.fn<SellerApiService['listMyListings']>(),
    listAvailableSlots: jest.fn<SellerApiService['listAvailableSlots']>(),
  };
  marketApi.getAuction.mockReturnValue(of(AUCTION));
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
  sellerApi.listMyListings.mockReturnValue(of(pageResult([SELLER_ASSET])));
  sellerApi.listAvailableSlots.mockReturnValue(of([AVAILABILITY]));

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
      { provide: WorkspaceStoreService, useValue: {} },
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
  afterEach(() => {
    TestBed.resetTestingModule();
  });

  it('lets the buyer compare bids and select a winning seller', async () => {
    const { fixture, marketApi, sellerApi } = await render(BUYER, [SECOND_BID, BEST_BID]);
    const component = fixture.componentInstance;

    expect(component.sortedBids().map((bid) => bid.id)).toEqual([BEST_BID.id, SECOND_BID.id]);
    expect(component.canSelectWinner()).toBe(true);
    expect(sellerApi.listMyListings).not.toHaveBeenCalled();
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

  it('loads matching seller supply and submits a bid with the selected listing', async () => {
    const { fixture, marketApi, sellerApi } = await render(SELLER, []);
    const component = fixture.componentInstance;

    expect(sellerApi.listMyListings).toHaveBeenCalled();
    expect(sellerApi.listAvailableSlots).toHaveBeenCalledTimes(1);
    expect(sellerApi.listAvailableSlots).toHaveBeenCalledWith(SELLER_ASSET.id);
    expect(component.eligibleMatches()).toHaveLength(1);
    expect(fixture.nativeElement.textContent).toContain('Penawaran Anda');

    component.openBid();
    component.bidForm.controls.confirmed.setValue(true);
    component.submitBid();

    expect(marketApi.createBid).toHaveBeenCalledTimes(1);
    expect(marketApi.createBid).toHaveBeenCalledWith({
      auctionId: AUCTION.id,
      assetId: SELLER_ASSET.id,
      amount: AUCTION.startingPrice,
      currency: AUCTION.currency,
      notes: undefined,
    });
    expect(component.bids()).toHaveLength(1);
    expect(component.notice()).toBe('Penawaran berhasil dikirim kepada buyer.');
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
