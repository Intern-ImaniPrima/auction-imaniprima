import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { of } from 'rxjs';

import { MarketApiService } from '../../core/market-api.service';
import { Asset, Availability, Category } from '../../core/models';
import {
  RentalApiService,
  RentalCatalogFilters,
  RentalCatalogListing,
  RentalCatalogPage,
} from '../../core/rental-api.service';
import { BuyerHomePage } from './buyer-home-page';
import { SessionService } from '../../core/session.service';

function category(id: string, name: string, status: Category['status'] = 'ACTIVE'): Category {
  return { id, name, slug: id, status, durationUnit: 'day', attributes: [] } as unknown as Category;
}

function listing(
  id: string,
  sellerId: string,
  categoryId: string,
  price: number,
): RentalCatalogListing {
  return {
    asset: {
      id,
      name: `Produk ${id}`,
      categoryId,
      assetType: 'OTHER',
      status: 'ACTIVE',
      baseLocation: 'Senayan, Kebayoran Baru, Kota Administrasi Jakarta Selatan',
      owner: { id: sellerId, name: `Seller ${sellerId} (Demo)`, verificationStatus: 'VERIFIED' },
      metadata: { imageUrl: `/images/${id}.jpg` },
    } as unknown as Asset,
    slots: [
      {
        id: `${id}-slot`,
        assetId: id,
        startAt: '2026-11-02T00:00:00.000Z',
        endAt: '2026-12-31T00:00:00.000Z',
        priceAmount: price,
        currency: 'IDR',
        status: 'AVAILABLE',
      } as Availability,
    ],
  };
}

function page(items: RentalCatalogListing[], counts: Record<string, number>): RentalCatalogPage {
  return {
    items,
    meta: { page: 1, limit: 8, total: 30, totalPages: 1 },
    facets: {
      availableSlotCount: 0,
      verifiedListingCount: 0,
      locationCount: 12,
      categoryCounts: counts,
    },
  };
}

describe('BuyerHomePage', () => {
  afterEach(() => {
    TestBed.resetTestingModule();
  });

  function setup() {
    const counts = { trucks: 20, cranes: 10, empty: 0 };
    const listCatalog = jest.fn((filters: RentalCatalogFilters) => {
      if (filters.categoryId === 'trucks')
        return of(
          page(
            [listing('t1', 's1', 'trucks', 900000), listing('t2', 's2', 'trucks', 1200000)],
            counts,
          ),
        );
      if (filters.categoryId === 'cranes')
        return of(page([listing('c1', 's1', 'cranes', 5500000)], counts));
      return of(page([], counts));
    });
    TestBed.configureTestingModule({
      imports: [BuyerHomePage],
      providers: [
        provideRouter([]),
        {
          provide: SessionService,
          useValue: { isActiveSession: () => false, hasRole: () => false },
        },
        {
          provide: MarketApiService,
          useValue: {
            listCategories: () =>
              of({
                items: [
                  category('cranes', 'Crane'),
                  category('trucks', 'Truk'),
                  category('empty', 'Kosong'),
                  category('off', 'Diarsipkan', 'ARCHIVED'),
                ],
                meta: { page: 1, limit: 20, total: 4, totalPages: 1 },
              }),
          },
        },
        { provide: RentalApiService, useValue: { listCatalog } },
      ],
    });
    const fixture = TestBed.createComponent(BuyerHomePage);
    fixture.detectChanges();
    return { fixture, listCatalog };
  }

  it('shows categories that have listings, largest first, with a photo of one of them', () => {
    const { fixture } = setup();
    const home = fixture.componentInstance;

    expect(home.shelves().map((shelf) => [shelf.category.name, shelf.count])).toEqual([
      ['Truk', 20],
      ['Crane', 10],
    ]);
    expect(home.shelves()[0].imageUrl).toBe('/images/t1.jpg');
    const tiles = fixture.nativeElement.querySelectorAll('.category-tile');
    expect(tiles.length).toBe(2);
    expect(tiles[0].getAttribute('href')).toBe('/rentals?category=trucks');
  });

  it('switches the popular shelf by category pill and lists each verified seller once', () => {
    const { fixture } = setup();
    const home = fixture.componentInstance;

    expect(
      fixture.nativeElement.querySelectorAll('.listing-grid app-rental-listing-card').length,
    ).toBe(2);
    const pills: HTMLButtonElement[] = Array.from(
      fixture.nativeElement.querySelectorAll('.shelf-pills button'),
    );
    pills[1].click();
    fixture.detectChanges();

    expect(pills[1].getAttribute('aria-pressed')).toBe('true');
    expect(
      fixture.nativeElement.querySelectorAll('.listing-grid app-rental-listing-card').length,
    ).toBe(1);
    expect(home.sellers().map((seller) => [seller.id, seller.categories])).toEqual([
      ['s1', ['Truk', 'Crane']],
      ['s2', ['Truk']],
    ]);
    expect(home.initials('Seller s1 (Demo)')).toBe('SS');
  });
});
