import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { TestBed } from '@angular/core/testing';
import { HttpErrorResponse } from '@angular/common/http';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { BehaviorSubject, Subject, of, throwError } from 'rxjs';
import { MarketApiService, PublicAuction } from '../../core/market-api.service';
import { PageResult } from '../../core/models';
import { SessionService } from '../../core/session.service';
import { PublicAuctionsPage } from './public-auctions-page';

const auction: PublicAuction = {
  id: 'auction',
  title: 'Sewa 6 lapangan untuk acara',
  description: 'Lapangan setara dengan penerangan.',
  category: { id: 'sport', name: 'Lapangan olahraga' },
  status: 'OPEN',
  startAt: '2099-01-01T02:00:00Z',
  endAt: '2099-01-01T10:00:00Z',
  biddingEndAt: '2098-12-30T10:00:00Z',
  quantity: 6,
  maxQuantity: 7,
  maxBudget: 8000000,
  currency: 'IDR',
  area: 'Jakarta',
  images: [],
};
describe('Public Reverse discovery', () => {
  afterEach(() => {
    TestBed.resetTestingModule();
  });
  function setup(id: string | null = null) {
    const params = new BehaviorSubject(convertToParamMap(id ? { id } : {}));
    const api = {
      listCategories: jest
        .fn<MarketApiService['listCategories']>()
        .mockReturnValue(of({ items: [], meta: { page: 1, limit: 100, total: 0, totalPages: 0 } })),
      listPublicAuctions: jest
        .fn<MarketApiService['listPublicAuctions']>()
        .mockReturnValue(
          of({ items: [auction], meta: { page: 1, limit: 12, total: 1, totalPages: 1 } }),
        ),
      getPublicAuction: jest
        .fn<MarketApiService['getPublicAuction']>()
        .mockReturnValue(of(auction)),
    };
    TestBed.configureTestingModule({
      imports: [PublicAuctionsPage],
      providers: [
        provideRouter([]),
        {
          provide: ActivatedRoute,
          useValue: { paramMap: params },
        },
        { provide: MarketApiService, useValue: api },
        {
          provide: SessionService,
          useValue: { isActiveSession: () => false, hasRole: () => false },
        },
      ],
    });
    const fixture = TestBed.createComponent(PublicAuctionsPage);
    fixture.detectChanges();
    return { fixture, api, params };
  }
  it('lists public requests and filters while creation points to the guarded route', () => {
    const { fixture, api } = setup();
    expect(fixture.nativeElement.textContent).toContain(auction.title);
    expect(fixture.nativeElement.querySelector('a[href="/buyer/requests/new"]')).toBeTruthy();
    fixture.componentInstance.query = 'lapangan';
    fixture.componentInstance.search();
    expect(api.listPublicAuctions).toHaveBeenLastCalledWith({
      query: 'lapangan',
      categoryId: '',
      page: 1,
    });
    expect(api.getPublicAuction).not.toHaveBeenCalled();
  });

  it('preserves loaded results and retries the same page after pagination fails', () => {
    const { fixture, api } = setup();
    const page = fixture.componentInstance;
    page.total.set(2);
    api.listPublicAuctions.mockReturnValueOnce(
      throwError(() => new HttpErrorResponse({ status: 503 })),
    );
    page.more();
    fixture.detectChanges();
    expect(page.items()).toEqual([auction]);
    expect(page.page()).toBe(1);
    expect(page.error()).toBeNull();
    expect(page.loadMoreError()).toContain('Coba lagi');
    expect(fixture.nativeElement.textContent).toContain(auction.title);
    api.listPublicAuctions.mockReturnValueOnce(
      of({
        items: [{ ...auction, id: 'second' }],
        meta: { page: 2, limit: 12, total: 2, totalPages: 2 },
      }),
    );
    page.more();
    expect(api.listPublicAuctions).toHaveBeenLastCalledWith({ query: '', categoryId: '', page: 2 });
    expect(page.items().map((item) => item.id)).toEqual(['auction', 'second']);
    expect(page.page()).toBe(2);
    expect(page.loadMoreError()).toBeNull();
  });

  it('does not mix unsubmitted filters into the next page and resets filters explicitly', () => {
    const { fixture, api } = setup();
    const page = fixture.componentInstance;
    page.query = ' lapangan ';
    page.categoryId = 'sport';
    page.search();
    page.query = 'kapal';
    page.categoryId = 'ship';
    page.more();
    expect(api.listPublicAuctions).toHaveBeenLastCalledWith({
      query: 'lapangan',
      categoryId: 'sport',
      page: 2,
    });
    page.clearFilters();
    expect(api.listPublicAuctions).toHaveBeenLastCalledWith({ query: '', categoryId: '', page: 1 });
    expect(page.items()).toEqual([auction]);
    expect(page.page()).toBe(1);
  });

  it('ignores stale search responses and duplicate load-more clicks while loading', () => {
    const { fixture, api } = setup();
    const first = new Subject<PageResult<PublicAuction>>();
    const second = new Subject<PageResult<PublicAuction>>();
    api.listPublicAuctions.mockReturnValueOnce(first).mockReturnValueOnce(second);
    const page = fixture.componentInstance;
    page.query = 'first';
    page.search();
    page.more();
    expect(api.listPublicAuctions).toHaveBeenCalledTimes(2);
    page.query = 'second';
    page.search();
    first.next({ items: [auction], meta: { page: 1, limit: 12, total: 1, totalPages: 1 } });
    expect(page.items()).toEqual([]);
    second.next({
      items: [{ ...auction, id: 'latest' }],
      meta: { page: 1, limit: 12, total: 1, totalPages: 1 },
    });
    expect(page.items()[0].id).toBe('latest');
    expect(page.loading()).toBe(false);
  });

  it('clears the previous detail during navigation and distinguishes unavailable from server errors', () => {
    const { fixture, api, params } = setup('auction');
    const pending = new Subject<PublicAuction>();
    api.getPublicAuction.mockReturnValueOnce(pending);
    params.next(convertToParamMap({ id: 'next' }));
    expect(fixture.componentInstance.auction()).toBeNull();
    expect(fixture.componentInstance.loading()).toBe(true);
    pending.error(new HttpErrorResponse({ status: 500 }));
    expect(fixture.componentInstance.error()).toBe(
      'Detail kebutuhan belum bisa dimuat. Coba lagi.',
    );
    api.getPublicAuction.mockReturnValueOnce(
      throwError(() => new HttpErrorResponse({ status: 404 })),
    );
    fixture.componentInstance.load();
    expect(fixture.componentInstance.error()).toBe(
      'Kebutuhan tidak tersedia atau penawaran sudah ditutup.',
    );
  });
  it('shows request details and sends participation to login with the Seller offer return URL', () => {
    const { fixture, api } = setup('auction');
    expect(api.getPublicAuction).toHaveBeenCalledWith('auction');
    expect(api.listPublicAuctions).not.toHaveBeenCalled();
    const link = fixture.nativeElement.querySelector('.primary-action') as HTMLAnchorElement;
    expect(link.getAttribute('href')).toContain('/auth?returnUrl=');
    expect(new URL(link.href, 'http://localhost').searchParams.get('returnUrl')).toBe(
      '/seller/requests/auction/bid',
    );
    expect(fixture.nativeElement.textContent).toContain('8.000.000');
  });
});
