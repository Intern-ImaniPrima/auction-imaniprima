import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router, provideRouter } from '@angular/router';
import { of, throwError } from 'rxjs';
import { MarketApiService } from '../../core/market-api.service';
import { SellerApiService } from '../../core/seller-api.service';
import { SessionService } from '../../core/session.service';
import { NotificationRealtimeService } from '../../core/notification-realtime.service';
import { WorkspaceStoreService } from '../../core/workspace-store.service';
import {
  AllocationPreview,
  Asset,
  Auction,
  Bid,
  Notification,
  OrderGroup,
} from '../../core/models';
import { AuctionDetailPage } from './auction-detail-page';

const listing: Asset = {
  id: 'listing',
  ownerId: 'seller',
  categoryId: 'category',
  name: 'Lapangan A',
  assetType: 'OTHER',
  status: 'ACTIVE',
  baseLocation: 'Jakarta',
  totalQuantity: 4,
  createdAt: '2026-01-01',
};
const auction: Auction = {
  id: 'auction',
  creatorId: 'buyer',
  title: 'Turnamen enam lapangan',
  auctionType: 'REVERSE',
  status: 'OPEN',
  startAt: '2026-01-01',
  endAt: '2099-10-01',
  startingPrice: 8000000,
  currency: 'IDR',
  createdAt: '2026-01-01',
  serviceRequest: {
    id: 'request',
    buyerId: 'buyer',
    categoryId: 'category',
    requestType: 'OTHER',
    title: 'Turnamen enam lapangan',
    currency: 'IDR',
    status: 'ON_AUCTION',
    quantity: 6,
    maxQuantity: null,
    fulfillmentMode: 'MULTI_SELLER',
    startAt: '2099-10-20T02:00:00Z',
    endAt: '2099-10-20T10:00:00Z',
    createdAt: '2026-01-01',
  },
};
const unitBid: Bid = {
  id: 'unit-bid',
  auctionId: 'auction',
  bidderId: 'seller',
  amount: 4000000,
  quantity: 4,
  priceBasis: 'PER_UNIT',
  unitOfferAmount: 1000000,
  currency: 'IDR',
  status: 'ACTIVE',
  submittedAt: '2026-10-14',
};
const packageBid: Bid = {
  id: 'package-bid',
  auctionId: 'auction',
  bidderId: 'seller-2',
  amount: 1500000,
  quantity: 2,
  priceBasis: 'FIXED_PACKAGE',
  unitOfferAmount: null,
  currency: 'IDR',
  status: 'ACTIVE',
  submittedAt: '2026-10-14',
};
const preview = (overrides: Partial<AllocationPreview> = {}): AllocationPreview => ({
  previewOnly: true,
  canConfirm: true,
  currency: 'IDR',
  totalAmount: 5500000,
  complete: true,
  withinBudget: true,
  issues: [],
  coverage: [],
  allocations: [],
  ...overrides,
});

async function render(role: 'BUYER' | 'VENDOR') {
  const api = {
    getAuction: jest.fn<MarketApiService['getAuction']>().mockReturnValue(of(auction)),
    listAllAuctionBids: jest
      .fn<MarketApiService['listAllAuctionBids']>()
      .mockReturnValue(of(role === 'BUYER' ? [unitBid, packageBid] : [])),
    createBid: jest.fn<MarketApiService['createBid']>(),
    selectAuctionWinner: jest.fn<MarketApiService['selectAuctionWinner']>(),
    previewAllocation: jest.fn<MarketApiService['previewAllocation']>(),
    confirmAllocation: jest.fn<MarketApiService['confirmAllocation']>(),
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
      {
        provide: SellerApiService,
        useValue: {
          listBidResources: jest
            .fn<SellerApiService['listBidResources']>()
            .mockReturnValue(of([listing])),
          listCalendarSlots: jest
            .fn<SellerApiService['listCalendarSlots']>()
            .mockReturnValue(of([])),
        },
      },
      {
        provide: SessionService,
        useValue: {
          mode: signal('api'),
          user: signal({ id: role === 'BUYER' ? 'buyer' : 'seller', name: 'Akun uji' }),
          hasRole: (name: string) => name === role,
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
  const dialog = fixture.nativeElement.querySelector('dialog') as HTMLDialogElement | null;
  if (dialog) Object.assign(dialog, { showModal: jest.fn(), close: jest.fn() });
  return { fixture, component: fixture.componentInstance, api };
}

describe('Multi-Seller reverse auction', () => {
  afterEach(() => {
    TestBed.resetTestingModule();
  });

  it('lets a Seller quote part of the need at a price per unit', async () => {
    const { component, api, fixture } = await render('VENDOR');
    api.createBid.mockReturnValue(of({ ...unitBid, id: 'new' }));
    component.openBid();
    fixture.detectChanges();
    expect(component.quantityBounds().minimum).toBe(1);
    component.bidForm.patchValue({
      priceBasis: 'PER_UNIT',
      quantity: 3,
      amount: 900000,
      confirmed: true,
    });
    fixture.detectChanges();
    expect(component.offerTotal()).toBe(2700000);
    component.submitBid();
    const payload = api.createBid.mock.calls[0][0];
    expect(payload).toMatchObject({ priceBasis: 'PER_UNIT', unitOfferAmount: 900000, quantity: 3 });
    expect(payload).not.toHaveProperty('amount');
  });

  it('sends a fixed package as a whole total', async () => {
    const { component, api, fixture } = await render('VENDOR');
    api.createBid.mockReturnValue(of({ ...packageBid, id: 'new' }));
    component.openBid();
    fixture.detectChanges();
    component.bidForm.patchValue({ quantity: 2, amount: 1500000, confirmed: true });
    fixture.detectChanges();
    component.submitBid();
    const payload = api.createBid.mock.calls[0][0];
    expect(payload).toMatchObject({ amount: 1500000, quantity: 2 });
    expect(payload).not.toHaveProperty('unitOfferAmount');
  });

  it('lets the Buyer compose a mix that the server prices before confirming', async () => {
    const { component, api, fixture } = await render('BUYER');
    api.previewAllocation.mockReturnValue(
      of(
        preview({
          canConfirm: false,
          complete: false,
          totalAmount: 4000000,
          issues: [{ code: 'QUANTITY_SHORTAGE', missingQuantity: 2 }],
        }),
      ),
    );
    component.toggleAllocation(unitBid, true);
    expect(api.previewAllocation).toHaveBeenLastCalledWith('auction', [
      { bidId: 'unit-bid', quantity: 4 },
    ]);
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Kurang 2 unit');
    const confirm = [...fixture.nativeElement.querySelectorAll('button')].find((button) =>
      button.textContent.includes('Konfirmasi alokasi'),
    ) as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);

    api.previewAllocation.mockReturnValue(of(preview()));
    component.toggleAllocation(packageBid, true);
    fixture.detectChanges();
    expect(component.allocatedUnits()).toBe(6);
    expect(confirm.disabled).toBe(false);

    const router = TestBed.inject(Router);
    const navigate = jest.spyOn(router, 'navigate').mockResolvedValue(true);
    api.confirmAllocation.mockReturnValue(of({ id: 'group-1' } as OrderGroup));
    component.confirmAllocation();
    expect(api.confirmAllocation).toHaveBeenCalledWith('auction', [
      { bidId: 'unit-bid', quantity: 4 },
      { bidId: 'package-bid', quantity: 2 },
    ]);
    expect(navigate).toHaveBeenCalledWith(['/orders/groups', 'group-1']);
  });

  it('only lets a per-unit offer be partly taken and keeps the Buyer informed on a refusal', async () => {
    const { component, api } = await render('BUYER');
    api.previewAllocation.mockReturnValue(of(preview({ canConfirm: false })));
    component.toggleAllocation(unitBid, true);
    component.setAllocationQuantity(unitBid, 9);
    expect(component.allocation()['unit-bid']).toBe(4);
    component.setAllocationQuantity(unitBid, 2);
    expect(component.allocation()['unit-bid']).toBe(2);
    component.toggleAllocation(packageBid, true);
    component.setAllocationQuantity(packageBid, 1);
    expect(component.allocation()['package-bid']).toBe(2);

    api.previewAllocation.mockReturnValue(
      throwError(() => ({ error: { message: 'Jadwal penawaran tidak lagi tersedia.' } })),
    );
    component.toggleAllocation(unitBid, false);
    expect(component.allocationPreview()).toBeNull();
    expect(component.allocationError()).toBe('Jadwal penawaran tidak lagi tersedia.');
  });
});
