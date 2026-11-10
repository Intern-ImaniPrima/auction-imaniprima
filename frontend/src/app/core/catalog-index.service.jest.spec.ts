import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { TestBed } from '@angular/core/testing';
import { firstValueFrom, of, throwError } from 'rxjs';

import { CatalogIndexService } from './catalog-index.service';
import { Asset } from './models';
import { RentalApiService, RentalCatalogFilters, RentalCatalogPage } from './rental-api.service';

function item(id: string, categoryId: string, createdAt: string, photos: number, slots = 1) {
  return {
    asset: {
      id,
      categoryId,
      createdAt,
      media: Array.from({ length: photos }, (_, index) => ({
        id: `${id}-${index}`,
        sortOrder: index,
        url: `https://img.test/${id}-${index}.jpg`,
      })),
    } as unknown as Asset,
    slots: Array.from({ length: slots }, () => ({ priceAmount: 1 })),
  } as RentalCatalogPage['items'][number];
}

function page(
  items: RentalCatalogPage['items'],
  categoryCounts: Record<string, number> = {},
): RentalCatalogPage {
  return {
    items,
    meta: { page: 1, limit: 24, total: 0, totalPages: 1 },
    facets: {
      availableSlotCount: 0,
      verifiedListingCount: 0,
      locationCount: 0,
      categoryCounts,
    },
  };
}

describe('CatalogIndexService', () => {
  afterEach(() => {
    TestBed.resetTestingModule();
  });

  function setup(listCatalog: (filters: RentalCatalogFilters) => unknown) {
    const spy = jest.fn(listCatalog);
    TestBed.configureTestingModule({
      providers: [{ provide: RentalApiService, useValue: { listCatalog: spy } }],
    });
    return { service: TestBed.inject(CatalogIndexService), spy };
  }

  it('reads one catalogue page and asks only for the categories it does not picture', async () => {
    const { service, spy } = setup((filters) =>
      filters.categoryId
        ? of(page([item('boat-1', 'boats', '2026-10-01', 2)]))
        : of(
            page([item('truck-1', 'trucks', '2026-10-01', 2)], {
              trucks: 30,
              boats: 4,
            }),
          ),
    );

    const photos = await firstValueFrom(service.categoryPhotos());
    await firstValueFrom(service.categoryPhotos());

    expect([...photos.keys()].sort()).toEqual(['boats', 'trucks']);
    expect(spy).toHaveBeenCalledTimes(2);
    expect(spy).toHaveBeenLastCalledWith({ categoryId: 'boats', page: 1, limit: 6 });
  });

  it('pictures each category with its newest listing that has several photos', async () => {
    const { service } = setup(() =>
      of(
        page([
          item('old-gallery', 'trucks', '2026-09-01', 3),
          item('new-single', 'trucks', '2026-10-20', 1),
          item('new-gallery', 'trucks', '2026-10-10', 3),
        ]),
      ),
    );

    const photos = await firstValueFrom(service.categoryPhotos());

    expect(photos.get('trucks')).toBe('https://img.test/new-gallery-0.jpg');
  });

  it('returns no photos on failure and retries on the next call', async () => {
    let calls = 0;
    const { service } = setup(() =>
      ++calls === 1 ? throwError(() => new Error('down')) : of(page([])),
    );

    expect((await firstValueFrom(service.categoryPhotos())).size).toBe(0);
    await firstValueFrom(service.categoryPhotos());
    expect(calls).toBe(2);
  });
});
