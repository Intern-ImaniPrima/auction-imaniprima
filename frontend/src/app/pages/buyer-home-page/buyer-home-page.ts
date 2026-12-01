import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AppIcon } from '../../shared/icon/icon';
import { forkJoin, from, mergeMap, of, toArray } from 'rxjs';
import { catchError, map } from 'rxjs/operators';

import { listingThumbnailUrl } from '../../core/listing-media';
import { MarketApiService } from '../../core/market-api.service';
import { Category } from '../../core/models';
import {
  RentalApiService,
  RentalCatalogFacets,
  RentalCatalogListing,
} from '../../core/rental-api.service';
import { RentalListingCard } from '../../shared/rental-listing-card/rental-listing-card';
import { Spinner } from '../../shared/spinner/spinner';
import { SessionService } from '../../core/session.service';

interface CategoryShelf {
  category: Category;
  count: number;
  imageUrl: string | null;
  listings: RentalCatalogListing[];
}

interface FeaturedSeller {
  id: string;
  name: string;
  area: string;
  categories: string[];
}

const SHELF_SIZE = 8;
const SHELF_LIMIT = 8;
const SELLER_LIMIT = 8;

// Buyer storefront: what can be rented, by category, from which verified sellers. Every
// number on it comes from the live catalogue.
@Component({
  selector: 'app-buyer-home-page',
  imports: [RouterLink, RentalListingCard, Spinner, AppIcon],
  templateUrl: './buyer-home-page.html',
  styleUrl: './buyer-home-page.scss',
})
export class BuyerHomePage implements OnInit {
  readonly session = inject(SessionService);
  private readonly marketApi = inject(MarketApiService);
  private readonly rentalApi = inject(RentalApiService);

  readonly loading = signal(true);
  readonly error = signal<string | null>(null);
  readonly total = signal(0);
  readonly facets = signal<RentalCatalogFacets | null>(null);
  readonly shelves = signal<CategoryShelf[]>([]);
  readonly activeKey = signal<string | null>(null);

  readonly activeShelf = computed(() => {
    const shelves = this.shelves();
    return shelves.find((shelf) => shelf.category.id === this.activeKey()) ?? shelves[0] ?? null;
  });

  readonly sellers = computed<FeaturedSeller[]>(() => {
    const sellers = new Map<string, FeaturedSeller>();
    for (const shelf of this.shelves()) {
      for (const { asset } of shelf.listings) {
        const owner = asset.owner;
        if (!owner || owner.verificationStatus !== 'VERIFIED') continue;
        const seller = sellers.get(owner.id);
        if (seller) {
          if (!seller.categories.includes(shelf.category.name)) {
            seller.categories.push(shelf.category.name);
          }
        } else {
          const parts = (asset.baseLocation || '').split(',');
          sellers.set(owner.id, {
            id: owner.id,
            name: owner.name,
            area: parts[parts.length - 1].trim(),
            categories: [shelf.category.name],
          });
        }
      }
    }
    return [...sellers.values()]
      .sort((left, right) => right.categories.length - left.categories.length)
      .slice(0, SELLER_LIMIT);
  });

  ngOnInit(): void {
    this.load();
  }

  load(): void {
    this.loading.set(true);
    this.error.set(null);
    forkJoin({
      categories: this.marketApi.listCategories(true),
      overview: this.rentalApi.listCatalog({ page: 1, limit: 1 }, true),
    }).subscribe({
      next: ({ categories, overview }) => {
        this.total.set(overview.meta.total);
        this.facets.set(overview.facets);
        const counts = overview.facets.categoryCounts;
        const active = categories.items
          .filter((category) => category.status === 'ACTIVE' && (counts[category.id] || 0) > 0)
          .sort((left, right) => (counts[right.id] || 0) - (counts[left.id] || 0))
          .slice(0, SHELF_LIMIT);
        from(active)
          .pipe(
            mergeMap(
              (category) =>
                this.rentalApi
                  .listCatalog({ categoryId: category.id, page: 1, limit: SHELF_SIZE }, true)
                  .pipe(
                    map((page) => toShelf(category, counts[category.id] || 0, page.items)),
                    catchError(() => of(toShelf(category, counts[category.id] || 0, []))),
                  ),
              4,
            ),
            toArray(),
          )
          .subscribe((shelves) => {
            const order = new Map(active.map((category, index) => [category.id, index]));
            this.shelves.set(
              shelves.sort(
                (left, right) =>
                  (order.get(left.category.id) ?? 0) - (order.get(right.category.id) ?? 0),
              ),
            );
            this.loading.set(false);
          });
      },
      error: (error) => {
        this.loading.set(false);
        this.error.set(error?.error?.message || 'Beranda belum dapat dimuat.');
      },
    });
  }

  selectShelf(key: string): void {
    this.activeKey.set(key);
  }

  cheapest(listing: RentalCatalogListing): number {
    return Math.min(...listing.slots.map((slot) => slot.priceAmount || 0));
  }

  earliest(listing: RentalCatalogListing): string {
    return listing.slots
      .map((slot) => slot.startAt)
      .sort((left, right) => new Date(left).getTime() - new Date(right).getTime())[0];
  }

  initials(name: string): string {
    return name
      .replace(/\(.*?\)/g, '')
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0].toUpperCase())
      .join('');
  }
}

function toShelf(
  category: Category,
  count: number,
  listings: RentalCatalogListing[],
): CategoryShelf {
  const withSlots = listings.filter((listing) => listing.slots.length > 0);
  const pictured = withSlots.find((listing) => listingThumbnailUrl(listing.asset));
  return {
    category,
    count,
    imageUrl: pictured ? listingThumbnailUrl(pictured.asset) : null,
    listings: withSlots,
  };
}
