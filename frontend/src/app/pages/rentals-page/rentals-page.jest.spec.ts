import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { of, Subject, throwError } from 'rxjs';

import { MarketApiService } from '../../core/market-api.service';
import { Asset, Availability, Category, PageResult, User } from '../../core/models';
import { RentalApiService, RentalCatalogPage } from '../../core/rental-api.service';
import { SessionService } from '../../core/session.service';
import { RentalsPage } from './rentals-page';
import { CatalogIndexService } from '../../core/catalog-index.service';

const BUYER: User = {
  id: 'buyer-catalog',
  name: 'Buyer Catalog',
  email: 'buyer.catalog@example.test',
  verificationStatus: 'VERIFIED',
  status: 'ACTIVE',
  roles: ['BUYER'],
};

function emptyPage<T>(): PageResult<T> {
  return { items: [], meta: { page: 1, limit: 100, total: 0, totalPages: 0 } };
}

function catalogAsset(index: number): Asset {
  return {
    id: `asset-${index}`,
    ownerId: 'seller-catalog',
    name: `Produk sewa ${index}`,
    description: `Deskripsi produk ${index}`,
    assetType: 'OTHER',
    status: 'ACTIVE',
    baseLocation: 'Jakarta',
    serviceArea: 'Jabodetabek',
    capacityValue: index,
    capacityUnit: 'unit',
    createdAt: '2026-09-01T00:00:00.000Z',
    owner: {
      id: 'seller-catalog',
      name: 'Seller Catalog',
      email: 'seller.catalog@example.test',
      verificationStatus: 'VERIFIED',
      status: 'ACTIVE',
    },
  };
}

function catalogAvailability(index: number): Availability {
  return {
    id: `availability-${index}`,
    assetId: `asset-${index}`,
    status: 'AVAILABLE',
    startAt: `2026-10-${String(index + 1).padStart(2, '0')}T08:00:00.000Z`,
    endAt: `2026-10-${String(index + 1).padStart(2, '0')}T12:00:00.000Z`,
    priceAmount: 500_000 + index * 50_000,
    currency: 'IDR',
  };
}

function catalogPage(
  assets: Asset[],
  slots: Availability[],
  page: number,
  total: number,
): RentalCatalogPage {
  return {
    items: assets.map((asset) => ({
      asset,
      slots: slots.filter((slot) => slot.assetId === asset.id),
    })),
    meta: { page, limit: 8, total, totalPages: Math.ceil(total / 8) },
    facets: {
      availableSlotCount: total,
      verifiedListingCount: total,
      locationCount: 1,
      categoryCounts: {},
    },
  };
}

describe('RentalsPage', () => {
  it('applies dates, quantity, price and province together, not on each checkbox or slider change', async () => {
    const catalog = {
      listCatalog: jest.fn<RentalApiService['listCatalog']>(() => of(catalogPage([], [], 1, 0))),
    };
    await TestBed.configureTestingModule({
      imports: [RentalsPage],
      providers: [
        provideRouter([]),
        {
          provide: CatalogIndexService,
          useValue: { all: () => of([]), categoryPhotos: () => of(new Map()) },
        },
        {
          provide: MarketApiService,
          useValue: { listCategories: () => of(emptyPage<Category>()) },
        },
        { provide: RentalApiService, useValue: catalog },
        {
          provide: SessionService,
          useValue: {
            mode: signal('api'),
            user: signal(BUYER),
            isActiveSession: () => true,
            hasRole: (role: string) => role === 'BUYER',
          },
        },
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(RentalsPage);
    fixture.detectChanges();
    const component = fixture.componentInstance;
    const calls = catalog.listCatalog.mock.calls.length;
    component.applyPrice({ min: 50000, max: 200000 });
    component.toggleProvince('31');
    expect(catalog.listCatalog).toHaveBeenCalledTimes(calls);
    component.filterForm.patchValue({
      startFrom: '2099-11-21T09:00',
      endAt: '2099-11-21T12:00',
      quantity: 3,
    });
    component.applyFilters();
    expect(catalog.listCatalog).toHaveBeenLastCalledWith(
      expect.objectContaining({
        bookingStartAt: '2099-11-21T02:00:00.000Z',
        bookingEndAt: '2099-11-21T05:00:00.000Z',
        quantity: 3,
        minPrice: 50000,
        maxPrice: 200000,
        provinceCodes: ['31'],
      }),
      false,
    );
    const applied = catalog.listCatalog.mock.calls.length;
    component.filterForm.controls.endAt.setValue('2099-11-21T08:00');
    component.applyFilters();
    expect(component.filterError()).toBeTruthy();
    expect(catalog.listCatalog).toHaveBeenCalledTimes(applied);
  });
  afterEach(() => {
    TestBed.resetTestingModule();
  });

  it('keeps the latest results when an older catalogue response arrives later', async () => {
    const first = new Subject<RentalCatalogPage>();
    const latest = new Subject<RentalCatalogPage>();
    const rentalApi = { listCatalog: jest.fn<RentalApiService['listCatalog']>() };
    rentalApi.listCatalog.mockReturnValueOnce(first).mockReturnValueOnce(latest);
    await TestBed.configureTestingModule({
      imports: [RentalsPage],
      providers: [
        provideRouter([]),
        {
          provide: CatalogIndexService,
          useValue: { all: () => of([]), categoryPhotos: () => of(new Map()) },
        },
        {
          provide: MarketApiService,
          useValue: { listCategories: () => of(emptyPage<Category>()) },
        },
        { provide: RentalApiService, useValue: rentalApi },
        {
          provide: SessionService,
          useValue: {
            mode: signal('api'),
            user: signal(BUYER),
            isActiveSession: () => true,
            hasRole: (role: string) => role === 'BUYER',
          },
        },
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(RentalsPage);
    fixture.detectChanges();
    const page = fixture.componentInstance;
    page.filterForm.controls.query.setValue('truk');
    page.applyFilters();
    latest.next(catalogPage([catalogAsset(2)], [catalogAvailability(2)], 1, 1));
    latest.complete();
    first.next(catalogPage([catalogAsset(1)], [catalogAvailability(1)], 1, 1));
    first.complete();
    expect(page.catalogAssets().map((asset) => asset.id)).toEqual(['asset-2']);
    expect(page.loading()).toBe(false);
    expect(page.loadFailed()).toBe(false);
  });

  it('shows a retry state instead of an empty catalog when loading fails', async () => {
    const marketApi = { listCategories: jest.fn<MarketApiService['listCategories']>() };
    const rentalApi = { listCatalog: jest.fn<RentalApiService['listCatalog']>() };
    marketApi.listCategories.mockReturnValue(
      throwError(() => ({ error: { message: 'Katalog sedang tidak tersedia.' } })),
    );
    rentalApi.listCatalog.mockReturnValue(of(catalogPage([], [], 1, 0)));

    await TestBed.configureTestingModule({
      imports: [RentalsPage],
      providers: [
        {
          provide: CatalogIndexService,
          useValue: { all: () => of([]), categoryPhotos: () => of(new Map()) },
        },
        provideRouter([]),
        { provide: MarketApiService, useValue: marketApi },
        { provide: RentalApiService, useValue: rentalApi },
        {
          provide: SessionService,
          useValue: {
            mode: signal<'api'>('api'),
            user: signal(BUYER),
            isActiveSession: () => true,
            hasRole: (role: string) => role === 'BUYER',
          },
        },
      ],
    }).compileComponents();

    const fixture = TestBed.createComponent(RentalsPage);
    fixture.detectChanges();
    const component = fixture.componentInstance;

    expect(component.loadFailed()).toBe(true);
    expect(fixture.nativeElement.textContent).toContain('Katalog belum dapat dimuat');
    expect(fixture.nativeElement.textContent).not.toContain('Belum ada produk yang cocok');

    marketApi.listCategories.mockReturnValue(of(emptyPage<Category>()));
    fixture.nativeElement.querySelector('.load-failure button').click();
    fixture.detectChanges();

    expect(component.loadFailed()).toBe(false);
    expect(fixture.nativeElement.textContent).toContain('Belum ada produk yang cocok');
  });

  it('shows the catalog in batches and lets the buyer reveal more listings', async () => {
    const assets = Array.from({ length: 10 }, (_, index) => catalogAsset(index + 1));
    const slots = Array.from({ length: 10 }, (_, index) => catalogAvailability(index + 1));
    const marketApi = { listCategories: jest.fn<MarketApiService['listCategories']>() };
    const rentalApi = { listCatalog: jest.fn<RentalApiService['listCatalog']>() };
    marketApi.listCategories.mockReturnValue(of(emptyPage<Category>()));
    [
      of(catalogPage(assets.slice(0, 8), slots, 1, 10)),
      of(catalogPage(assets.slice(8), slots, 2, 10)),
    ].forEach((response) => rentalApi.listCatalog.mockReturnValueOnce(response));

    await TestBed.configureTestingModule({
      imports: [RentalsPage],
      providers: [
        {
          provide: CatalogIndexService,
          useValue: { all: () => of([]), categoryPhotos: () => of(new Map()) },
        },
        provideRouter([]),
        { provide: MarketApiService, useValue: marketApi },
        { provide: RentalApiService, useValue: rentalApi },
        {
          provide: SessionService,
          useValue: {
            mode: signal<'api'>('api'),
            user: signal(BUYER),
            isActiveSession: () => true,
            hasRole: (role: string) => role === 'BUYER',
          },
        },
      ],
    }).compileComponents();

    const fixture = TestBed.createComponent(RentalsPage);
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelectorAll('.listing-card').length).toBe(8);
    expect(fixture.nativeElement.textContent).not.toContain('Menampilkan');
    const cta = fixture.nativeElement.querySelector('.request-cta');
    expect(cta.previousElementSibling.tagName).toBe('APP-RENTAL-LISTING-CARD');
    expect(cta.querySelector('a').getAttribute('href')).toBe('/buyer/requests/new');

    // jsdom has no IntersectionObserver, so the manual fallback button is shown.
    fixture.nativeElement.querySelector('app-load-more button').click();
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelectorAll('.listing-card').length).toBe(10);
    expect(fixture.nativeElement.querySelector('app-load-more')).toBeNull();
    expect(fixture.nativeElement.querySelectorAll('.request-cta').length).toBe(1);
    expect(rentalApi.listCatalog.mock.calls.map(([filters]) => filters?.page)).toEqual([1, 2]);
  });

  it('stops loading automatically after a failed batch and offers a retry', async () => {
    const assets = Array.from({ length: 10 }, (_, index) => catalogAsset(index + 1));
    const slots = Array.from({ length: 10 }, (_, index) => catalogAvailability(index + 1));
    const marketApi = { listCategories: jest.fn<MarketApiService['listCategories']>() };
    const rentalApi = { listCatalog: jest.fn<RentalApiService['listCatalog']>() };
    marketApi.listCategories.mockReturnValue(of(emptyPage<Category>()));
    rentalApi.listCatalog
      .mockReturnValueOnce(of(catalogPage(assets.slice(0, 8), slots, 1, 10)))
      .mockReturnValueOnce(throwError(() => ({ error: { message: 'Koneksi terputus.' } })))
      .mockReturnValueOnce(of(catalogPage(assets.slice(8), slots, 2, 10)));

    await TestBed.configureTestingModule({
      imports: [RentalsPage],
      providers: [
        {
          provide: CatalogIndexService,
          useValue: { all: () => of([]), categoryPhotos: () => of(new Map()) },
        },
        provideRouter([]),
        { provide: MarketApiService, useValue: marketApi },
        { provide: RentalApiService, useValue: rentalApi },
        {
          provide: SessionService,
          useValue: {
            mode: signal<'api'>('api'),
            user: signal(BUYER),
            isActiveSession: () => true,
            hasRole: (role: string) => role === 'BUYER',
          },
        },
      ],
    }).compileComponents();

    const fixture = TestBed.createComponent(RentalsPage);
    fixture.detectChanges();
    const component = fixture.componentInstance;

    component.showMoreListings();
    fixture.detectChanges();

    expect(component.loadMoreFailed()).toBe(true);
    expect(fixture.nativeElement.textContent).toContain('Koneksi terputus.');
    const retry = fixture.nativeElement.querySelector('app-load-more button');
    expect(retry.textContent.trim()).toBe('Coba lagi');

    retry.click();
    fixture.detectChanges();

    expect(component.loadMoreFailed()).toBe(false);
    expect(fixture.nativeElement.querySelectorAll('.listing-card').length).toBe(10);
  });

  it('hides empty categories and keeps the others after one is selected', async () => {
    const category = (id: string): Category => ({
      id,
      name: `Kategori ${id}`,
      slug: id,
      status: 'ACTIVE',
    });
    const withCounts = (categoryCounts: Record<string, number>): RentalCatalogPage => {
      const page = catalogPage([], [], 1, 0);
      return { ...page, facets: { ...page.facets, categoryCounts } };
    };
    const marketApi = { listCategories: jest.fn<MarketApiService['listCategories']>() };
    const rentalApi = { listCatalog: jest.fn<RentalApiService['listCatalog']>() };
    marketApi.listCategories.mockReturnValue(
      of({ ...emptyPage<Category>(), items: [category('a'), category('b'), category('empty')] }),
    );
    // The API counts inside the active category filter, so selecting "a" reports 0 for "b".
    rentalApi.listCatalog
      .mockReturnValueOnce(of(withCounts({ a: 3, b: 2 })))
      .mockReturnValueOnce(of(withCounts({ a: 3 })));

    await TestBed.configureTestingModule({
      imports: [RentalsPage],
      providers: [
        {
          provide: CatalogIndexService,
          useValue: { all: () => of([]), categoryPhotos: () => of(new Map()) },
        },
        provideRouter([]),
        { provide: MarketApiService, useValue: marketApi },
        { provide: RentalApiService, useValue: rentalApi },
        {
          provide: SessionService,
          useValue: {
            mode: signal<'api'>('api'),
            user: signal(BUYER),
            isActiveSession: () => true,
            hasRole: (role: string) => role === 'BUYER',
          },
        },
      ],
    }).compileComponents();

    const fixture = TestBed.createComponent(RentalsPage);
    fixture.detectChanges();
    const chipLabels = () =>
      [...fixture.nativeElement.querySelectorAll('.category-card')].map((chip: Element) =>
        chip.textContent?.replace(/\s+/g, ' ').trim(),
      );

    expect(chipLabels()).toEqual(['Semua kategori', 'Kategori a 3', 'Kategori b 2']);

    fixture.componentInstance.selectCategory('a');
    fixture.detectChanges();

    expect(chipLabels()).toEqual(['Semua kategori', 'Kategori a 3', 'Kategori b 2']);
  });

  it('filters provinces on the server and shows its province counts', async () => {
    const located = (index: number, regencyCode: string): Asset => ({
      ...catalogAsset(index),
      metadata: { address: { provinceCode: regencyCode.slice(0, 2), regencyCode } },
    });
    const assets = [
      located(1, '64.72'),
      located(2, '31.74'),
      located(3, '64.71'),
      located(4, '31.71'),
      located(5, '64.72'),
    ];
    const slots = assets.map((_, index) => catalogAvailability(index + 1));
    const withProvinces = (page: RentalCatalogPage): RentalCatalogPage => ({
      ...page,
      facets: { ...page.facets, provinceCounts: { 64: 3, 31: 2 } },
    });
    const marketApi = { listCategories: jest.fn<MarketApiService['listCategories']>() };
    const rentalApi = { listCatalog: jest.fn<RentalApiService['listCatalog']>() };
    marketApi.listCategories.mockReturnValue(of(emptyPage<Category>()));
    rentalApi.listCatalog
      .mockReturnValueOnce(of(withProvinces(catalogPage(assets, slots, 1, 5))))
      .mockReturnValueOnce(
        of(withProvinces(catalogPage([assets[0], assets[2], assets[4]], slots, 1, 3))),
      );

    await TestBed.configureTestingModule({
      imports: [RentalsPage],
      providers: [
        { provide: CatalogIndexService, useValue: { all: () => of([]) } },
        provideRouter([]),
        { provide: MarketApiService, useValue: marketApi },
        { provide: RentalApiService, useValue: rentalApi },
        {
          provide: SessionService,
          useValue: {
            mode: signal<'api'>('api'),
            user: signal(BUYER),
            isActiveSession: () => true,
            hasRole: (role: string) => role === 'BUYER',
          },
        },
      ],
    }).compileComponents();

    const fixture = TestBed.createComponent(RentalsPage);
    fixture.detectChanges();
    const page = fixture.componentInstance;

    expect(page.provinceFacets().map((facet) => [facet.key, facet.label, facet.count])).toEqual([
      ['64', 'Kalimantan Timur', 3],
      ['31', 'Daerah Khusus Ibukota Jakarta', 2],
    ]);
    page.toggleProvince('64');
    expect(rentalApi.listCatalog).toHaveBeenCalledTimes(1);
    page.applyFilters();
    fixture.detectChanges();

    expect(rentalApi.listCatalog).toHaveBeenCalledTimes(2);
    expect(rentalApi.listCatalog).toHaveBeenLastCalledWith(
      expect.objectContaining({ page: 1, provinceCodes: ['64'] }),
      false,
    );
    expect(page.listings().map((listing) => listing.asset.id)).toEqual([
      'asset-1',
      'asset-3',
      'asset-5',
    ]);
    expect(page.resultTotal()).toBe(3);
    expect(page.activeFilterCount()).toBe(1);
  });

  it('aligns rendered listings to complete rows across paginated batches without orphan slots before CTA', async () => {
    const assets = Array.from({ length: 30 }, (_, index) => catalogAsset(index + 1));
    const slots = Array.from({ length: 30 }, (_, index) => catalogAvailability(index + 1));
    const marketApi = { listCategories: jest.fn<MarketApiService['listCategories']>() };
    const rentalApi = { listCatalog: jest.fn<RentalApiService['listCatalog']>() };
    marketApi.listCategories.mockReturnValue(of(emptyPage<Category>()));
    [
      of(catalogPage(assets.slice(0, 12), slots, 1, 30)),
      of(catalogPage(assets.slice(12, 24), slots, 2, 30)),
      of(catalogPage(assets.slice(24, 30), slots, 3, 30)),
    ].forEach((response) => rentalApi.listCatalog.mockReturnValueOnce(response));

    await TestBed.configureTestingModule({
      imports: [RentalsPage],
      providers: [
        {
          provide: CatalogIndexService,
          useValue: { all: () => of([]), categoryPhotos: () => of(new Map()) },
        },
        provideRouter([]),
        { provide: MarketApiService, useValue: marketApi },
        { provide: RentalApiService, useValue: rentalApi },
        {
          provide: SessionService,
          useValue: {
            mode: signal<'api'>('api'),
            user: signal(BUYER),
            isActiveSession: () => true,
            hasRole: (role: string) => role === 'BUYER',
          },
        },
      ],
    }).compileComponents();

    const fixture = TestBed.createComponent(RentalsPage);
    fixture.detectChanges();

    const childrenAfterPage1 = Array.from(
      fixture.nativeElement.querySelector('.listing-grid').children as HTMLCollection,
    );
    const cardsPage1 = fixture.nativeElement.querySelectorAll('app-rental-listing-card');
    expect(cardsPage1.length).toBe(10);
    expect(childrenAfterPage1[10].classList.contains('request-cta')).toBe(true);
    expect(childrenAfterPage1.length).toBe(11);
    expect(fixture.nativeElement.querySelector('app-load-more')).not.toBeNull();

    fixture.nativeElement.querySelector('app-load-more button').click();
    fixture.detectChanges();

    const childrenAfterPage2 = Array.from(
      fixture.nativeElement.querySelector('.listing-grid').children as HTMLCollection,
    );
    const cardsPage2 = fixture.nativeElement.querySelectorAll('app-rental-listing-card');
    expect(cardsPage2.length).toBe(22);
    expect(fixture.nativeElement.querySelectorAll('.request-cta').length).toBe(1);
    expect(childrenAfterPage2[10].classList.contains('request-cta')).toBe(true);
    expect(
      childrenAfterPage2.slice(11).every((el) => el.tagName === 'APP-RENTAL-LISTING-CARD'),
    ).toBe(true);
    expect(fixture.nativeElement.querySelector('app-load-more')).not.toBeNull();

    fixture.nativeElement.querySelector('app-load-more button').click();
    fixture.detectChanges();

    const cardsPage3 = fixture.nativeElement.querySelectorAll('app-rental-listing-card');
    expect(cardsPage3.length).toBe(30);
    expect(fixture.nativeElement.querySelectorAll('.request-cta').length).toBe(1);
    expect(fixture.nativeElement.querySelector('app-load-more')).toBeNull();
  });
});
