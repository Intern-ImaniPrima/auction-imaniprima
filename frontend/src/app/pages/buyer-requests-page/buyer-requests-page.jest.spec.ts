import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { of, Subject, throwError } from 'rxjs';
import { signal } from '@angular/core';
import { NotificationRealtimeService } from '../../core/notification-realtime.service';

import { MarketApiService } from '../../core/market-api.service';
import { Auction, Bid, Category, Notification, PageResult } from '../../core/models';
import { BuyerRequestsPage } from './buyer-requests-page';
import { CatalogIndexService } from '../../core/catalog-index.service';

function emptyPage<T>(): PageResult<T> {
  return { items: [], meta: { page: 1, limit: 50, total: 0, totalPages: 0 } };
}

function emptyWorkspace() {
  return {
    items: [],
    meta: { page: 1, limit: 6, total: 0, totalPages: 0 },
    facets: { all: 0, active: 0, drafts: 0, bidding: 0, selected: 0, completed: 0 },
  };
}

describe('BuyerRequestsPage', () => {
  afterEach(() => {
    TestBed.resetTestingModule();
  });

  it('shows a retry state instead of an empty workspace when loading fails', async () => {
    const marketApi = {
      getBookingPolicy: jest.fn<MarketApiService['getBookingPolicy']>().mockReturnValue(
        of({
          userId: 'buyer-test',
          verificationStatus: 'VERIFIED',
          sellerKybRequired: true,
          buyerKycRequired: false,
          buyerKycThresholdAmount: null,
          listingApprovalRequired: true,
          defaultCurrency: 'IDR',
        }),
      ),
      listMyRequestWorkspace: jest.fn<MarketApiService['listMyRequestWorkspace']>(),
      getServiceRequest: jest.fn<MarketApiService['getServiceRequest']>(),
      listMyAuctions: jest.fn<MarketApiService['listMyAuctions']>(),
      listCategories: jest.fn<MarketApiService['listCategories']>(),
      listAllAuctionBids: jest.fn<MarketApiService['listAllAuctionBids']>(),
    };
    marketApi.listMyRequestWorkspace.mockReturnValue(
      throwError(() => ({ error: { message: 'Workspace sedang tidak tersedia.' } })),
    );
    marketApi.listMyAuctions.mockReturnValue(of(emptyPage<Auction>()));
    marketApi.listCategories.mockReturnValue(of(emptyPage<Category>()));
    marketApi.listAllAuctionBids.mockReturnValue(of([]));

    await TestBed.configureTestingModule({
      imports: [BuyerRequestsPage],
      providers: [
        {
          provide: NotificationRealtimeService,
          useValue: {
            latestNotification: signal<Notification | null>(null),
            connected: signal(false),
          },
        },
        {
          provide: CatalogIndexService,
          useValue: { all: () => of([]), categoryPhotos: () => of(new Map()) },
        },
        provideRouter([]),
        {
          provide: ActivatedRoute,
          useValue: {
            paramMap: of(convertToParamMap({})),
            snapshot: { paramMap: convertToParamMap({}) },
          },
        },
        { provide: MarketApiService, useValue: marketApi },
      ],
    }).compileComponents();

    const fixture = TestBed.createComponent(BuyerRequestsPage);
    fixture.detectChanges();
    const component = fixture.componentInstance;
    component.winnerConfirmationId.set('pending-winner');
    component.action.set('SELECT_WINNER:pending-winner');
    component.cancelWinnerSelection();
    expect(component.winnerConfirmationId()).toBe('pending-winner');
    component.action.set(null);
    component.cancelWinnerSelection();
    expect(component.winnerConfirmationId()).toBeNull();

    expect(component.loadFailed()).toBe(true);
    expect(fixture.nativeElement.textContent).toContain('Kebutuhan belum dapat dimuat');
    expect(fixture.nativeElement.textContent).not.toContain('Belum ada kebutuhan layanan');

    marketApi.listMyRequestWorkspace.mockReturnValue(of(emptyWorkspace()));
    fixture.nativeElement.querySelector('.load-failure button').click();
    fixture.detectChanges();

    expect(component.loadFailed()).toBe(false);
    expect(fixture.nativeElement.textContent).toContain('Belum ada kebutuhan layanan');

    const auction = {
      id: 'auction-current',
      status: 'OPEN',
      serviceRequestId: 'request-current',
    } as Auction;
    const bid = {
      id: 'bid-current',
      auctionId: auction.id,
      amount: 700000,
      status: 'ACTIVE',
    } as Bid;
    marketApi.listMyAuctions.mockReturnValue(of({ ...emptyPage<Auction>(), items: [auction] }));
    marketApi.listAllAuctionBids.mockReturnValue(of([bid]));
    const realtime = TestBed.inject(NotificationRealtimeService);
    const before = marketApi.listMyAuctions.mock.calls.length;
    realtime.latestNotification.set({
      id: 'bid-notice',
      type: 'BID_SUBMITTED',
      referenceType: 'BID',
      referenceId: bid.id,
    } as Notification);
    fixture.detectChanges();
    expect(marketApi.listMyAuctions.mock.calls.length).toBeGreaterThan(before);
    expect(component.bidsByAuction()[auction.id]).toEqual([bid]);
    const afterNotification = marketApi.listMyAuctions.mock.calls.length;
    realtime.connected.set(true);
    fixture.detectChanges();
    expect(marketApi.listMyAuctions.mock.calls.length).toBeGreaterThan(afterNotification);
  });

  it('resets requestSaved when navigating back to /buyer/requests/new', async () => {
    const paramMap$ = new Subject<ReturnType<typeof convertToParamMap>>();
    const category = {
      id: 'cat-1',
      name: 'Ruang Meeting',
      slug: 'ruang-meeting',
      durationUnit: 'hour',
      status: 'ACTIVE',
      attributes: [],
    } as Category;
    const createdRequest = {
      id: 'req-created-1',
      categoryId: category.id,
      title: 'Butuh ruang rapat',
      description: 'Untuk 10 orang',
      startAt: '2099-05-01T02:00:00.000Z',
      endAt: '2099-05-01T10:00:00.000Z',
      maxBudget: 1500000,
      currency: 'IDR',
      status: 'DRAFT',
    };
    const marketApi = {
      getBookingPolicy: jest.fn<MarketApiService['getBookingPolicy']>().mockReturnValue(
        of({
          userId: 'buyer-test',
          verificationStatus: 'VERIFIED',
          sellerKybRequired: true,
          buyerKycRequired: false,
          buyerKycThresholdAmount: null,
          listingApprovalRequired: true,
          defaultCurrency: 'IDR',
        }),
      ),
      listMyRequestWorkspace: jest.fn().mockReturnValue(of(emptyWorkspace())),
      getServiceRequest: jest.fn().mockReturnValue(of(createdRequest)),
      listMyAuctions: jest.fn().mockReturnValue(of(emptyPage<Auction>())),
      listCategories: jest
        .fn()
        .mockReturnValue(of({ ...emptyPage<Category>(), items: [category] })),
      listAllAuctionBids: jest.fn().mockReturnValue(of([])),
      createServiceRequest: jest.fn().mockReturnValue(of(createdRequest)),
    };

    await TestBed.configureTestingModule({
      imports: [BuyerRequestsPage],
      providers: [
        {
          provide: NotificationRealtimeService,
          useValue: {
            latestNotification: signal<Notification | null>(null),
            connected: signal(false),
          },
        },
        {
          provide: CatalogIndexService,
          useValue: { all: () => of([]), categoryPhotos: () => of(new Map()) },
        },
        provideRouter([]),
        {
          provide: ActivatedRoute,
          useValue: {
            paramMap: paramMap$.asObservable(),
            snapshot: { paramMap: convertToParamMap({ requestId: 'new' }) },
          },
        },
        { provide: MarketApiService, useValue: marketApi },
      ],
    }).compileComponents();

    const fixture = TestBed.createComponent(BuyerRequestsPage);
    fixture.detectChanges();
    const component = fixture.componentInstance;

    component.selectedCategoryId.set(category.id);
    component.requestForm.patchValue({
      categoryId: category.id,
      title: 'Kebutuhan Pertama',
      description: 'Deskripsi lengkap pertama',
      maxBudget: 1500000,
    });
    const validDeadline = component.requestForm.controls.biddingEndAt.value;
    component.createStep.set(2);
    for (const invalidDeadline of [
      '2020-01-01T09:00',
      component.requestForm.controls.startAt.value,
      '2099-01-01T09:00',
    ]) {
      component.requestForm.controls.biddingEndAt.setValue(invalidDeadline);
      component.goToCreateStep(3);
      expect(component.createStep()).toBe(2);
      expect(component.error()).toContain('Batas penawaran');
    }
    component.requestForm.controls.biddingEndAt.setValue(validDeadline);
    component.goToCreateStep(3);
    expect(component.createStep()).toBe(3);
    component.createRequest(false);
    expect(marketApi.createServiceRequest).toHaveBeenCalledTimes(1);

    paramMap$.next(convertToParamMap({ requestId: 'req-created-1' }));
    fixture.detectChanges();
    paramMap$.next(convertToParamMap({ requestId: 'new' }));
    fixture.detectChanges();

    expect(component.createMode()).toBe(true);
    expect(component.selectedCategoryId()).toBe('');
    component.selectedCategoryId.set(category.id);
    component.requestForm.patchValue({
      categoryId: category.id,
      title: 'Kebutuhan Kedua',
      description: 'Deskripsi lengkap kedua',
      maxBudget: 2000000,
    });
    component.createRequest(false);
    expect(marketApi.createServiceRequest).toHaveBeenCalledTimes(2);
  });
});
