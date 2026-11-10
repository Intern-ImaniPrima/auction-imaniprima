import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { of, throwError } from 'rxjs';

import { MarketApiService } from '../../core/market-api.service';
import { Auction, Category, PageResult } from '../../core/models';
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

    expect(component.loadFailed()).toBe(true);
    expect(fixture.nativeElement.textContent).toContain('Kebutuhan belum dapat dimuat');
    expect(fixture.nativeElement.textContent).not.toContain('Belum ada kebutuhan layanan');

    marketApi.listMyRequestWorkspace.mockReturnValue(of(emptyWorkspace()));
    fixture.nativeElement.querySelector('.load-failure button').click();
    fixture.detectChanges();

    expect(component.loadFailed()).toBe(false);
    expect(fixture.nativeElement.textContent).toContain('Belum ada kebutuhan layanan');
  });
});
