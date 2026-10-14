import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, provideRouter } from '@angular/router';
import { of, throwError } from 'rxjs';
import { MarketApiService } from '../../core/market-api.service';
import { SellerApiService } from '../../core/seller-api.service';
import { SessionService } from '../../core/session.service';
import { NotificationRealtimeService } from '../../core/notification-realtime.service';
import { WorkspaceStoreService } from '../../core/workspace-store.service';
import { Asset, Auction, Notification } from '../../core/models';
import { AuctionDetailPage } from './auction-detail-page';

const listing: Asset = {
  id: 'listing',
  ownerId: 'seller',
  categoryId: 'category',
  name: 'Ruang kecil',
  assetType: 'OTHER',
  status: 'ACTIVE',
  baseLocation: 'Jakarta',
  createdAt: '2026-01-01',
};
const auction: Auction = {
  id: 'auction',
  creatorId: 'buyer',
  title: 'Ruang pertemuan',
  auctionType: 'REVERSE',
  status: 'OPEN',
  startAt: '2026-01-01',
  endAt: '2099-10-01',
  startingPrice: 500000,
  currency: 'IDR',
  createdAt: '2026-01-01',
  serviceRequest: {
    id: 'request',
    buyerId: 'buyer',
    categoryId: 'category',
    requestType: 'OTHER',
    title: 'Ruang pertemuan',
    currency: 'IDR',
    status: 'ON_AUCTION',
    startAt: '2099-10-20T02:00:00Z',
    endAt: '2099-10-20T10:00:00Z',
    createdAt: '2026-01-01',
    requestedAttributeValues: [
      { id: 'required', serviceRequestId: 'request', categoryAttributeId: 'capacity', value: 50 },
    ],
  },
};
const pageResult = <T>(items: T[]) => ({
  items,
  meta: { page: 1, limit: 100, total: items.length, totalPages: 1 },
});

async function render() {
  const api = {
    getAuction: jest.fn<MarketApiService['getAuction']>().mockReturnValue(of(auction)),
    listAllAuctionBids: jest.fn<MarketApiService['listAllAuctionBids']>().mockReturnValue(of([])),
    createBid: jest.fn<MarketApiService['createBid']>(),
    selectAuctionWinner: jest.fn<MarketApiService['selectAuctionWinner']>(),
  };
  const sellerApi = {
    listMyListings: jest
      .fn<SellerApiService['listMyListings']>()
      .mockReturnValue(of(pageResult([listing]))),
    listAvailableSlots: jest.fn<SellerApiService['listAvailableSlots']>().mockReturnValue(of([])),
  };
  await TestBed.configureTestingModule({
    imports: [AuctionDetailPage],
    providers: [
      provideRouter([]),
      {
        provide: ActivatedRoute,
        useValue: { snapshot: { paramMap: { get: () => 'auction' }, data: {} } },
      },
      { provide: MarketApiService, useValue: api },
      { provide: SellerApiService, useValue: sellerApi },
      {
        provide: SessionService,
        useValue: {
          mode: signal('api'),
          user: signal({ id: 'seller', name: 'Seller' }),
          hasRole: (role: string) => role === 'VENDOR',
        },
      },
      {
        provide: NotificationRealtimeService,
        useValue: {
          connected: signal(false),
          latestNotification: signal<Notification | null>(null),
        },
      },
      { provide: WorkspaceStoreService, useValue: {} },
    ],
  }).compileComponents();
  const fixture = TestBed.createComponent(AuctionDetailPage);
  fixture.detectChanges();
  const dialog = fixture.nativeElement.querySelector('dialog') as HTMLDialogElement;
  Object.assign(dialog, { showModal: jest.fn(), close: jest.fn() });
  return { fixture, component: fixture.componentInstance, api, sellerApi, dialog };
}

describe('Reverse auction proposal UI', () => {
  afterEach(() => {
    TestBed.resetTestingModule();
  });

  it('opens a category-relevant proposal without requiring matching specs or a published calendar', async () => {
    const { component, dialog } = await render();
    component.openBid();
    expect(component.eligibleMatches()).toHaveLength(1);
    expect(component.needsSpecReview()).toBe(true);
    expect(component.showBidForm()).toBe(true);
    expect(dialog.showModal).toHaveBeenCalled();
  });

  it('requires explicit readiness in the form while keeping notes optional', async () => {
    const { component, api } = await render();
    component.openBid();
    component.submitBid();
    expect(api.createBid).not.toHaveBeenCalled();
    api.createBid.mockReturnValue(
      of({
        id: 'bid',
        auctionId: auction.id,
        bidderId: listing.ownerId,
        amount: 500000,
        currency: 'IDR',
        status: 'ACTIVE',
        submittedAt: '2026-10-14',
      }),
    );
    component.bidForm.patchValue({ confirmed: true });
    component.submitBid();
    expect(api.createBid).toHaveBeenCalledWith(expect.objectContaining({ notes: undefined }));
  });

  it('submits alternative times as WIB and preserves the form after an API conflict', async () => {
    const { component, api } = await render();
    api.createBid.mockReturnValue(
      throwError(() => ({ error: { message: 'Jadwal telah dipesan.' } })),
    );
    component.openBid();
    component.bidForm.patchValue({
      notes: 'Alternatif ruang kecil untuk lima peserta saja.',
      confirmed: true,
      alternativeTime: true,
      offeredStartAt: '2099-10-21T09:15',
      offeredEndAt: '2099-10-21T17:30',
    });
    component.submitBid();
    expect(api.createBid).toHaveBeenCalledWith(
      expect.objectContaining({
        assetId: listing.id,
        amount: 500000,
        offeredStartAt: '2099-10-21T02:15:00.000Z',
        offeredEndAt: '2099-10-21T10:30:00.000Z',
      }),
    );
    expect(component.showBidForm()).toBe(true);
    expect(component.bidForm.controls.notes.value).toContain('lima');
    expect(component.error()).toBe('Jadwal telah dipesan.');
  });

  it('shows a failed calendar request as a load error, not a claim of no availability', async () => {
    const { component, sellerApi } = await render();
    sellerApi.listAvailableSlots.mockReturnValue(throwError(() => new Error('Network')));
    component.load();
    expect(component.loadFailed()).toBe(true);
  });
});
