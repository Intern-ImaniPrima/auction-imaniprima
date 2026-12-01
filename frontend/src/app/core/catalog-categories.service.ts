import { Injectable, inject } from '@angular/core';
import { Observable, catchError, forkJoin, map, of, shareReplay } from 'rxjs';

import { MarketApiService } from './market-api.service';
import { Category } from './models';
import { RentalApiService } from './rental-api.service';

export interface CatalogCategory {
  category: Category;
  count: number;
}

// Active categories that have bookable listings, largest first. The header menu and the footer
// both list them; one request pair serves the whole session.
@Injectable({ providedIn: 'root' })
export class CatalogCategoriesService {
  private readonly marketApi = inject(MarketApiService);
  private readonly rentalApi = inject(RentalApiService);
  private cached: Observable<CatalogCategory[]> | null = null;

  list(): Observable<CatalogCategory[]> {
    this.cached ??= forkJoin({
      categories: this.marketApi.listCategories(true),
      catalog: this.rentalApi.listCatalog({ page: 1, limit: 1 }, true),
    }).pipe(
      map(({ categories, catalog }) =>
        categories.items
          .filter((category) => category.status === 'ACTIVE')
          .map((category) => ({
            category,
            count: catalog.facets.categoryCounts[category.id] || 0,
          }))
          .filter((item) => item.count > 0)
          .sort((left, right) => right.count - left.count),
      ),
      catchError(() => {
        this.cached = null;
        return of([]);
      }),
      shareReplay(1),
    );
    return this.cached;
  }
}
