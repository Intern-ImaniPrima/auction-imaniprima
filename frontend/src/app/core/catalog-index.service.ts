import { Injectable, inject } from '@angular/core';
import { Observable, catchError, concatMap, forkJoin, map, of, shareReplay } from 'rxjs';

import { listingImageUrl } from './listing-media';
import { RentalApiService, RentalCatalogListing } from './rental-api.service';

const FIRST_PAGE_LIMIT = 24;
const CATEGORY_PAGE_LIMIT = 6;

// A listing photo for each category, to picture requests and categories that have no photo of
// their own. One catalogue page covers most categories; each category still missing gets one
// small request of its own instead of loading the whole catalogue.
@Injectable({ providedIn: 'root' })
export class CatalogIndexService {
  private readonly rentalApi = inject(RentalApiService);
  private cached: Observable<Map<string, string>> | null = null;

  categoryPhotos(): Observable<Map<string, string>> {
    this.cached ??= this.rentalApi.listCatalog({ page: 1, limit: FIRST_PAGE_LIMIT }).pipe(
      concatMap((first) => {
        const photos = photosOf(first.items);
        const missing = Object.keys(first.facets.categoryCounts).filter((id) => !photos.has(id));
        if (missing.length === 0) return of(photos);
        return forkJoin(
          missing.map((categoryId) =>
            this.rentalApi.listCatalog({ categoryId, page: 1, limit: CATEGORY_PAGE_LIMIT }).pipe(
              map((page) => page.items),
              catchError(() => of<RentalCatalogListing[]>([])),
            ),
          ),
        ).pipe(map((pages) => new Map([...photos, ...photosOf(pages.flat())])));
      }),
      catchError(() => {
        this.cached = null;
        return of(new Map<string, string>());
      }),
      shareReplay(1),
    );
    return this.cached;
  }
}

// Listings with a full photo set first, newest first; one photo per category.
function photosOf(listings: RentalCatalogListing[]): Map<string, string> {
  const photos = new Map<string, string>();
  const ordered = [...listings].sort(
    (left, right) =>
      Number((right.asset.media?.length || 0) >= 2) -
        Number((left.asset.media?.length || 0) >= 2) ||
      Date.parse(right.asset.createdAt) - Date.parse(left.asset.createdAt),
  );
  for (const { asset } of ordered) {
    const id = asset.categoryId || asset.category?.id;
    const url = listingImageUrl(asset);
    if (id && url && !photos.has(id)) photos.set(id, url);
  }
  return photos;
}
