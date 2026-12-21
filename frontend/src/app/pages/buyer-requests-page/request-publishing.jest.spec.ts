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
import { ToastService } from '../../shared/feedback/toast.service';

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
    const toast = { success: jest.fn(), info: jest.fn() };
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
        { provide: ToastService, useValue: toast },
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
    return { component, api, router, toast };
  }
  it('opens the request, creates and publishes the auction once with an explicit deadline', () => {
    const { component, api, router, toast } = setup();
    component.createRequest(true);
    expect(api.createServiceRequest).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'OPEN', maxBudget: 800000 }),
    );
    expect(api.createAuction).toHaveBeenCalledWith(
      expect.objectContaining({ serviceRequestId: request.id, endAt: '2099-10-20T10:00:00.000Z' }),
    );
    expect(api.publishAuction).toHaveBeenCalledWith(auction.id);
    expect(toast.success).toHaveBeenCalledWith(expect.stringContaining('sudah diterbitkan'));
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
    const { component, api, router, toast } = setup();
    api.publishAuction.mockReturnValue(
      throwError(() => ({ error: { message: 'Koneksi terputus' } })),
    );
    component.createRequest(true);
    expect(toast.info).toHaveBeenCalledWith(expect.stringContaining('tidak perlu membuat ulang'));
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

  it('redirects back to the incomplete step when submitting from step 3 and preserves partial address drafts', () => {
    const { component, api } = setup();
    component.createStep.set(3);
    component.requestForm.controls.title.setValue('');
    component.createRequest(true);
    expect(component.createStep()).toBe(1);
    expect(api.createServiceRequest).not.toHaveBeenCalled();

    component.requestForm.controls.title.setValue(request.title);
    component.createStep.set(2);
    component.setAddressDraft({
      provinceCode: '31',
      province: 'DKI Jakarta',
      street: 'Jl. Merdeka',
    });
    component.previousCreateStep();
    expect(component.createStep()).toBe(1);
    component.goToCreateStep(2);
    expect(component.createStep()).toBe(2);
    expect(component.addressDraft()).toEqual({
      provinceCode: '31',
      province: 'DKI Jakarta',
      street: 'Jl. Merdeka',
    });

    component.createStep.set(3);
    component.createRequest(true);
    expect(component.createStep()).toBe(2);
    expect(component.error()).toContain('Lengkapi lokasi pelaksanaan');
    expect(api.createServiceRequest).not.toHaveBeenCalled();
  });
});
