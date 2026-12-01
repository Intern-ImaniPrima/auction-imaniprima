import { Component, inject } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { map } from 'rxjs';

import { ListingMap } from '../../shared/listing-map/listing-map';
import { SessionService } from '../../core/session.service';
import { RentalCatalogFilters } from '../../core/rental-api.service';

// Buyer landing: every bookable listing on a map of Indonesia. The catalog list stays on
// /rentals; this page only adds the geographic view.
@Component({
  selector: 'app-listing-map-page',
  imports: [ListingMap, RouterLink],
  templateUrl: './listing-map-page.html',
  styleUrl: './listing-map-page.scss',
})
export class ListingMapPage {
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  readonly session = inject(SessionService);
  readonly filters = toSignal<RentalCatalogFilters, RentalCatalogFilters>(
    this.route.queryParamMap.pipe(
      map((params): RentalCatalogFilters => ({
        query: params.get('q')?.trim() || undefined,
        categoryId: params.get('category') || undefined,
      })),
    ),
    { initialValue: {} },
  );

  chooseCategory(category: string | null): void {
    if ((this.route.snapshot.queryParamMap.get('category') || null) === category) return;
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { category, page: null },
      queryParamsHandling: 'merge',
    });
  }
}
