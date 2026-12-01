import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router, convertToParamMap, provideRouter } from '@angular/router';
import { of, throwError } from 'rxjs';
import { BuyerRequestsPage } from './buyer-requests-page';
import { MarketApiService } from '../../core/market-api.service';
import { CatalogIndexService } from '../../core/catalog-index.service';
import { NotificationRealtimeService } from '../../core/notification-realtime.service';
import { Auction, Category, ServiceRequest } from '../../core/models';

const category: Category = {
  id: 'trucks',
  name: 'Sewa Truk',
  slug: 'trucks',
  status: 'ACTIVE',
  durationUnit: 'hour',
  attributes: [],
};
const request = {
  id: 'request-new',
  categoryId: category.id,
  title: 'Angkutan acara',
  description: 'Truk untuk perlengkapan acara',
  status: 'OPEN',
} as ServiceRequest;
const auction = {
  id: 'auction-new',
  serviceRequestId: request.id,
  auctionType: 'REVERSE',
  status: 'DRAFT',
} as Auction;

describe('Single-command request publication', () => {
  afterEach(() => {
    sessionStorage.clear();
    TestBed.resetTestingModule();
  });
  function setup() {
    const api = {
      createServiceRequest: jest
        .fn<MarketApiService['createServiceRequest']>()
        .mockReturnValue(of(request)),
      createAuction: jest.fn<MarketApiService['createAuction']>().mockReturnValue(of(auction)),
      publishAuction: jest
        .fn<MarketApiService['publishAuction']>()
        .mockReturnValue(of({ ...auction, status: 'OPEN' })),
    };
    TestBed.configureTestingModule({
      imports: [BuyerRequestsPage],
      providers: [
        provideRouter([]),
        {
          provide: ActivatedRoute,
          useValue: {
            paramMap: of(convertToParamMap({ requestId: 'new' })),
            snapshot: { paramMap: convertToParamMap({ requestId: 'new' }) },
          },
        },
        { provide: MarketApiService, useValue: api },
        { provide: CatalogIndexService, useValue: { categoryPhotos: () => of(new Map()) } },
        {
          provide: NotificationRealtimeService,
          useValue: { latestNotification: signal(null), connected: signal(false) },
        },
      ],
    });
    const fixture = TestBed.createComponent(BuyerRequestsPage);
    const component = fixture.componentInstance;
    const router = TestBed.inject(Router);
    jest.spyOn(router, 'navigate').mockResolvedValue(true);
    component.categories.set([category]);
    component.selectedCategoryId.set(category.id);
    component.requestForm.patchValue({
      categoryId: category.id,
      title: request.title,
      description: request.description!,
      originLocation: 'Jakarta Selatan',
      maxBudget: 800000,
      startAt: '2099-10-21T09:00',
      endAt: '2099-10-21T12:00',
      biddingEndAt: '2099-10-20T17:00',
    });
    return { component, api, router };
  }
  it('opens the request, creates and publishes the auction once with an explicit deadline', () => {
    const { component, api, router } = setup();
    component.createRequest(true);
    expect(api.createServiceRequest).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'OPEN', maxBudget: 800000 }),
    );
    expect(api.createAuction).toHaveBeenCalledWith(
      expect.objectContaining({ serviceRequestId: request.id, endAt: '2099-10-20T10:00:00.000Z' }),
    );
    expect(api.publishAuction).toHaveBeenCalledWith(auction.id);
    expect(router.navigate).toHaveBeenCalledWith(['/buyer/requests', request.id]);
    component.createRequest(true);
    expect(api.createServiceRequest).toHaveBeenCalledTimes(1);
  });
  it('does not create a request when bidding would continue into the usage interval', () => {
    const { component, api } = setup();
    component.requestForm.controls.biddingEndAt.setValue('2099-10-21T10:00');
    component.createRequest(true);
    expect(api.createServiceRequest).not.toHaveBeenCalled();
    expect(component.error()).toContain('sebelum layanan dimulai');
  });
  it('keeps a saved request recoverable if auction publication fails, without creating duplicates', () => {
    const { component, api, router } = setup();
    api.publishAuction.mockReturnValue(
      throwError(() => ({ error: { message: 'Koneksi terputus' } })),
    );
    component.createRequest(true);
    expect(component.notice()).toContain('tidak perlu membuat ulang');
    expect(component.auctions()[0].id).toBe(auction.id);
    expect(router.navigate).toHaveBeenCalledWith(['/buyer/requests', request.id]);
    component.createRequest(true);
    expect(api.createServiceRequest).toHaveBeenCalledTimes(1);
    expect(component.action()).toBeNull();
  });
  it('keeps draft saving separate from opening an auction', () => {
    const { component, api } = setup();
    component.createRequest(false);
    expect(api.createServiceRequest).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'DRAFT' }),
    );
    expect(api.createAuction).not.toHaveBeenCalled();
  });
});
