import { NgTemplateOutlet } from '@angular/common';
import { DateTimeField } from '../../shared/date-time-field/date-time-field';
import { parseWibDateTime } from '../../core/wib-date-time';
import { Component, DestroyRef, OnInit, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormBuilder, ReactiveFormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { AppIcon } from '../../shared/icon/icon';
import { finalize, forkJoin } from 'rxjs';

import { activeCategoryAttributes } from '../../core/category-attributes';
import { MarketApiService } from '../../core/market-api.service';
import { Asset, Availability, Category, CategoryAttribute } from '../../core/models';
import {
  CatalogAttributeFilter,
  RentalCatalogFacets,
  RentalCatalogFilters,
  RentalCatalogPage,
  RentalApiService,
} from '../../core/rental-api.service';
import { SessionService } from '../../core/session.service';
import { attributeOptionLabel as formatAttributeOptionLabel } from '../../core/category-attributes';

import { listingArea } from '../../core/listing-location';
import { REGION_POINTS } from '../../core/region-points';
import { Showcase, ShowcaseSide, ShowcaseSlide } from '../../shared/showcase/showcase';
import { listingImageUrl } from '../../core/listing-media';
import { rentalDurationUnitLabel } from '../../core/rental-booking';
import { MoneyPipe } from '../../shared/money.pipe';
import { BookingRangePipe } from '../../shared/booking-range.pipe';
import { LoadMore } from '../../shared/load-more/load-more';
import { PriceRange, PriceRangeValue } from '../../shared/price-range/price-range';
import { RentalListingCard } from '../../shared/rental-listing-card/rental-listing-card';

type SortMode = 'SOONEST' | 'PRICE_ASC' | 'PRICE_DESC';

interface CatalogFilters {
  query: string;
  categoryId: string;
  startFrom: string;
  endAt?: string;
  quantity?: number;
  provinceCodes?: string[];
  minPrice?: number;
  maxPrice?: number;
  attributeFilters: CatalogAttributeFilter[];
}

interface AttributeFilterDraft {
  value?: string;
  min?: string;
  max?: string;
}

interface RentalListing {
  asset: Asset;
  slots: Availability[];
  nextSlot: Availability;
  minimumPriceSlot: Availability;
  minimumPrice: number;
}

/** The date filter is entered in WIB like every other schedule control; ISO values pass through. */
function wibFilterTime(value: string): number {
  const wib = parseWibDateTime(value);
  return Number.isFinite(wib.getTime()) ? wib.getTime() : Date.parse(value);
}

@Component({
  selector: 'app-rentals-page',
  imports: [
    LoadMore,
    Showcase,
    PriceRange,
    NgTemplateOutlet,
    ReactiveFormsModule,
    RentalListingCard,
    RouterLink,
    AppIcon,
    DateTimeField,
  ],
  templateUrl: './rentals-page.html',
  styleUrl: './rentals-page.scss',
})
export class RentalsPage implements OnInit {
  // 12 keeps API pages divisible by 2 and 4; placing the CTA after 10 cards fills
  // 2 rows of 3 beside the desktop filter rail plus 1 full 4-column row (and 5 rows of 2
  // on narrower viewports) with no empty slots before the banner.
  readonly pageSize = 12;
  readonly ctaAfterCount = 10;
  readonly mobileFiltersOpen = signal(false);
  private readonly fb = inject(FormBuilder);
  private readonly marketApi = inject(MarketApiService);
  private readonly rentalApi = inject(RentalApiService);
  readonly session = inject(SessionService);
  readonly priceDraft = signal<PriceRangeValue>({});
  private readonly route = inject(ActivatedRoute);
  private readonly destroyRef = inject(DestroyRef);
  private readonly money = new MoneyPipe();
  private loadSequence = 0;

  // Province choices are filtered on the server; the demo store filters them locally.
  readonly provinceCodes = signal<ReadonlySet<string>>(new Set());
  readonly showAllProvinces = signal(false);

  readonly slots = signal<Availability[]>([]);
  readonly categories = signal<Category[]>([]);
  readonly catalogAssets = signal<Asset[]>([]);
  readonly selectedCategoryId = signal('');
  readonly attributeFilterDrafts = signal<Record<string, AttributeFilterDraft>>({});
  readonly filters = signal<CatalogFilters>({
    query: '',
    categoryId: '',
    startFrom: '',
    attributeFilters: [],
  });
  readonly sortMode = signal<SortMode>('SOONEST');
  readonly visibleCount = signal(this.pageSize);
  readonly catalogPage = signal(1);
  readonly catalogTotal = signal(0);
  readonly catalogFacets = signal<RentalCatalogFacets>({
    availableSlotCount: 0,
    verifiedListingCount: 0,
    locationCount: 0,
    categoryCounts: {},
  });
  // Category counts from the last load without a category filter. The API counts categories
  // inside the active category filter, so a selected category would report 0 for all others.
  readonly browseCategoryCounts = signal<Record<string, number> | null>(null);
  readonly loading = signal(false);
  readonly loadingMore = signal(false);
  readonly loadMoreFailed = signal(false);
  readonly loadFailed = signal(false);
  readonly error = signal<string | null>(null);
  readonly filterError = signal<string | null>(null);

  readonly filterForm = this.fb.nonNullable.group({
    query: [''],
    categoryId: [''],
    startFrom: [''],
    endAt: [''],
    quantity: [1],
  });

  readonly visibleCategories = computed(() => {
    const counts = this.browseCategoryCounts();
    if (counts === null) return this.categories();

    return this.categories().filter(
      (category) => (counts[category.id] || 0) > 0 || category.id === this.selectedCategoryId(),
    );
  });
  readonly selectedCategory = computed(
    () => this.categories().find((category) => category.id === this.selectedCategoryId()) || null,
  );

  readonly filterableAttributes = computed(() =>
    activeCategoryAttributes(this.selectedCategory())
      .filter((attribute) => attribute.isFilterable)
      .sort((left, right) => left.sortOrder - right.sortOrder),
  );

  // The demo store has no server facets; its results stand in for them.
  readonly facetPool = computed(() =>
    this.listings().map(({ asset, slots }) => ({ asset, slots })),
  );
  // The server sends the cheapest rate of every matching listing, so the chart covers the whole
  // result without loading every page.
  readonly facetPrices = computed(() => this.catalogFacets().listingPrices ?? []);
  readonly provinceFacets = computed<Facet[]>(() => {
    const counts = this.catalogFacets().provinceCounts;
    if (!counts) {
      return countBy(
        this.facetPool(),
        ({ asset }) => provinceOf(asset),
        ({ asset }) => REGION_POINTS[provinceOf(asset) ?? '']?.[0] ?? '',
      );
    }
    return Object.entries(counts)
      .map(([key, count]) => ({ key, label: REGION_POINTS[key]?.[0] ?? key, count }))
      .sort(
        (left, right) => right.count - left.count || left.label.localeCompare(right.label, 'id'),
      );
  });
  readonly priceValue = this.priceDraft;
  readonly selectedBooking = computed(() => {
    const value = this.filters();
    return value.startFrom && value.endAt
      ? { start: value.startFrom, end: value.endAt, quantity: value.quantity || 1 }
      : null;
  });
  readonly bookingSummary = computed(() => {
    const booking = this.selectedBooking();
    if (!booking) return '';
    const interval = new BookingRangePipe().transform(
      new Date(wibFilterTime(booking.start)).toISOString(),
      new Date(wibFilterTime(booking.end)).toISOString(),
    );
    return `${booking.quantity} unit · ${interval}`;
  });

  readonly catalogAssetsById = computed(
    () => new Map(this.catalogAssets().map((asset) => [asset.id, asset])),
  );

  readonly listings = computed(() => {
    const groups = new Map<string, RentalListing>();
    for (const slot of this.slots()) {
      const asset = this.catalogAssetsById().get(slot.assetId);

      if (!asset) {
        continue;
      }

      const existing = groups.get(slot.assetId);

      if (!existing) {
        groups.set(slot.assetId, {
          asset,
          slots: [slot],
          nextSlot: slot,
          minimumPriceSlot: slot,
          minimumPrice: slot.priceAmount || 0,
        });
        continue;
      }

      existing.slots.push(slot);
      if ((slot.priceAmount || 0) < existing.minimumPrice) {
        existing.minimumPrice = slot.priceAmount || 0;
        existing.minimumPriceSlot = slot;
      }
      if (new Date(slot.startAt).getTime() < new Date(existing.nextSlot.startAt).getTime()) {
        existing.nextSlot = slot;
      }
    }

    return [...groups.values()].sort((left, right) => {
      if (this.sortMode() === 'PRICE_ASC') return left.minimumPrice - right.minimumPrice;
      if (this.sortMode() === 'PRICE_DESC') return right.minimumPrice - left.minimumPrice;
      return new Date(left.nextSlot.startAt).getTime() - new Date(right.nextSlot.startAt).getTime();
    });
  });

  readonly visibleListings = computed(() => {
    const list = this.listings();
    const hasMoreFromServer = this.catalogAssets().length < this.catalogTotal();
    if (!hasMoreFromServer || list.length <= this.ctaAfterCount) {
      return list;
    }
    const fullRowsAfterCta = Math.floor((list.length - this.ctaAfterCount) / 4) * 4;
    return list.slice(0, this.ctaAfterCount + fullRowsAfterCta);
  });
  readonly remainingListingCount = computed(() => {
    return Math.max(0, this.catalogTotal() - this.catalogAssets().length);
  });
  readonly resultTotal = computed(() => this.catalogTotal());
  // The first listings with photos lead the page as a showcase.
  // The newest loaded results that have several photos.
  private readonly pictured = computed(() =>
    this.facetPool()
      .filter(({ asset }) => (asset.media?.length || 0) >= 2)
      .sort((left, right) => Date.parse(right.asset.createdAt) - Date.parse(left.asset.createdAt))
      .slice(0, 6)
      .map(({ asset, slots }) => {
        const cheapest = slots.reduce((best, slot) =>
          (slot.priceAmount || 0) < (best.priceAmount || 0) ? slot : best,
        );
        return { asset, minimumPrice: cheapest.priceAmount || 0, nextSlot: cheapest };
      }),
  );
  readonly showcaseSlides = computed<ShowcaseSlide[]>(() =>
    this.pictured()
      .slice(0, 5)
      .map(({ asset }) => ({
        image: listingImageUrl(asset),
        chip: `${asset.category?.name ?? 'Produk'} · ${lastPart(asset.baseLocation)}`,
        title: asset.name,
        subtitle: asset.owner?.name ?? '',
        link: ['/rentals', asset.id],
      })),
  );
  readonly showcaseSide = computed<ShowcaseSide | null>(() => {
    const item = this.pictured()[5];
    if (!item) return null;
    const rate = this.money.transform(item.minimumPrice, item.nextSlot.currency);
    return {
      image: listingImageUrl(item.asset),
      title: item.asset.name,
      subtitle: item.asset.owner?.name ?? '',
      action: 'Lihat jadwal',
      actionDetail: `${rate}/${rentalDurationUnitLabel(item.asset.category?.durationUnit)}`,
      link: ['/rentals', item.asset.id],
    };
  });

  readonly activeFilterCount = computed(() => {
    const value = this.filters();
    return (
      [
        value.query,
        value.categoryId,
        value.startFrom,
        value.minPrice !== undefined || value.maxPrice !== undefined,
      ].filter(Boolean).length +
      value.attributeFilters.length +
      (value.provinceCodes?.length || 0)
    );
  });

  // The header search and category links open the catalogue with ?q= and ?category=.
  ngOnInit(): void {
    this.route.queryParamMap.pipe(takeUntilDestroyed(this.destroyRef)).subscribe((params) => {
      const query = params.get('q') ?? '';
      const categoryId = params.get('category') ?? '';
      this.filterForm.patchValue({ query, categoryId });
      this.selectedCategoryId.set(categoryId);
      this.attributeFilterDrafts.set({});
      this.filters.update((current) => ({ ...current, query, categoryId, attributeFilters: [] }));
      this.load();
    });
  }

  load(): void {
    const sequence = ++this.loadSequence;
    this.loadingMore.set(false);
    this.error.set(null);
    this.loadFailed.set(false);
    this.visibleCount.set(this.pageSize);
    this.catalogPage.set(1);
    this.catalogTotal.set(0);

    this.loading.set(true);
    forkJoin({
      categories: this.marketApi.listCategories(!this.session.isActiveSession()),
      catalog: this.rentalApi.listCatalog(
        this.toCatalogFilters(1),
        !this.session.isActiveSession(),
      ),
    })
      .pipe(
        finalize(() => {
          if (sequence === this.loadSequence) this.loading.set(false);
        }),
      )
      .subscribe({
        next: ({ categories, catalog }) => {
          if (sequence !== this.loadSequence) return;
          this.categories.set(categories.items.filter((category) => category.status === 'ACTIVE'));
          this.applyCatalogPage(catalog, false);
        },
        error: (error) => {
          if (sequence !== this.loadSequence) return;
          this.categories.set([]);
          this.catalogAssets.set([]);
          this.slots.set([]);
          this.loadFailed.set(true);
          this.error.set(error?.error?.message || 'Katalog sewa belum dapat dimuat.');
        },
      });
  }

  selectCategory(categoryId: string): void {
    this.filterForm.controls.categoryId.setValue(categoryId);
    this.selectedCategoryId.set(categoryId);
    this.attributeFilterDrafts.set({});
    this.applyFilters();
  }

  updateAttributeFilter(
    attributeId: string,
    field: keyof AttributeFilterDraft,
    event: Event,
  ): void {
    const value = (event.target as HTMLInputElement | HTMLSelectElement).value;

    this.attributeFilterDrafts.update((current) => {
      const next = { ...current };
      const draft = { ...(next[attributeId] || {}) };

      if (value === '') delete draft[field];
      else draft[field] = value;

      if (Object.keys(draft).length === 0) delete next[attributeId];
      else next[attributeId] = draft;

      return next;
    });
  }

  attributeFilterValue(attributeId: string, field: keyof AttributeFilterDraft): string {
    return this.attributeFilterDrafts()[attributeId]?.[field] || '';
  }

  attributeOptions(attribute: CategoryAttribute): string[] {
    const values = attribute.options?.['values'];
    return Array.isArray(values) ? values.map(String) : [];
  }

  attributeOptionLabel(option: string, options?: unknown): string {
    return formatAttributeOptionLabel(option, options);
  }

  applyPrice(range: PriceRangeValue): void {
    this.priceDraft.set(range);
  }

  clearProvinces(): void {
    this.provinceCodes.set(new Set());
  }

  toggleProvince(code: string): void {
    this.provinceCodes.update((current) => toggled(current, code));
  }

  applyFilters(): void {
    this.filterError.set(null);
    const value = this.filterForm.getRawValue();
    const start = wibFilterTime(value.startFrom),
      end = wibFilterTime(value.endAt);
    if (
      (value.startFrom || value.endAt || value.quantity > 1) &&
      (!value.startFrom ||
        !value.endAt ||
        !Number.isFinite(start) ||
        !Number.isFinite(end) ||
        start <= Date.now() ||
        end <= start)
    ) {
      this.filterError.set(
        'Pilih waktu mulai dan selesai sewa. Waktu selesai harus setelah mulai, dan jadwal belum lewat.',
      );
      return;
    }
    if (!Number.isInteger(value.quantity) || value.quantity < 1 || value.quantity > 10000) {
      this.filterError.set('Jumlah unit harus berupa angka bulat antara 1 dan 10.000.');
      return;
    }
    this.mobileFiltersOpen.set(false);

    this.filters.update((current) => ({
      ...current,
      query: value.query.trim(),
      categoryId: value.categoryId,
      startFrom: value.startFrom,
      endAt: value.endAt,
      quantity: value.quantity,
      provinceCodes: [...this.provinceCodes()],
      minPrice: this.priceDraft().min,
      maxPrice: this.priceDraft().max,
      attributeFilters: value.categoryId ? this.buildAttributeFilters() : [],
    }));
    this.load();
  }

  clearFilters(): void {
    this.filterError.set(null);
    this.filterForm.reset({ query: '', categoryId: '', startFrom: '', endAt: '', quantity: 1 });
    this.priceDraft.set({});
    this.selectedCategoryId.set('');
    this.attributeFilterDrafts.set({});
    this.provinceCodes.set(new Set());
    this.filters.set({ query: '', categoryId: '', startFrom: '', attributeFilters: [] });
    this.load();
  }

  changeSort(value: string): void {
    this.sortMode.set(value as SortMode);
    this.visibleCount.set(this.pageSize);
    this.load();
  }

  showMoreListings(): void {
    if (this.loadingMore() || this.remainingListingCount() === 0) return;
    const sequence = this.loadSequence;

    this.loadingMore.set(true);
    this.loadMoreFailed.set(false);
    this.error.set(null);
    this.rentalApi
      .listCatalog(this.toCatalogFilters(this.catalogPage() + 1), !this.session.isActiveSession())
      .pipe(
        finalize(() => {
          if (sequence === this.loadSequence) this.loadingMore.set(false);
        }),
      )
      .subscribe({
        next: (catalog) => {
          if (sequence === this.loadSequence) this.applyCatalogPage(catalog, true);
        },
        error: (error) => {
          if (sequence !== this.loadSequence) return;
          // Stop automatic retries; the buyer retries with the button.
          this.loadMoreFailed.set(true);
          this.error.set(error?.error?.message || 'Produk berikutnya belum dapat dimuat.');
        },
      });
  }

  listingCountForCategory(categoryId: string): number {
    const counts = this.selectedCategoryId()
      ? this.browseCategoryCounts() || this.catalogFacets().categoryCounts
      : this.catalogFacets().categoryCounts;
    return counts[categoryId] || 0;
  }

  private toCatalogFilters(page: number): RentalCatalogFilters {
    const value = this.filters();
    const filters: RentalCatalogFilters = {
      page,
      limit: this.pageSize,
      sort: this.sortMode(),
    };

    if (value.query) filters.query = value.query;
    if (value.categoryId) filters.categoryId = value.categoryId;
    if (value.attributeFilters.length) filters.attributeFilters = value.attributeFilters;
    if (value.startFrom && value.endAt) {
      filters.bookingStartAt = new Date(wibFilterTime(value.startFrom)).toISOString();
      filters.bookingEndAt = new Date(wibFilterTime(value.endAt)).toISOString();
      filters.quantity = value.quantity || 1;
    }
    if (value.minPrice !== undefined) filters.minPrice = value.minPrice;
    if (value.maxPrice !== undefined) filters.maxPrice = value.maxPrice;
    if (value.provinceCodes?.length) filters.provinceCodes = [...value.provinceCodes].sort();

    return filters;
  }

  private applyCatalogPage(catalog: RentalCatalogPage, append: boolean): void {
    const assets = catalog.items.map((listing) => listing.asset);
    const slots = catalog.items.flatMap((listing) => listing.slots);

    this.catalogAssets.update((current) => (append ? [...current, ...assets] : assets));
    this.slots.update((current) => (append ? [...current, ...slots] : slots));
    this.catalogPage.set(catalog.meta.page);
    this.catalogTotal.set(catalog.meta.total);
    this.catalogFacets.set(catalog.facets);
    if (!this.filters().categoryId) this.browseCategoryCounts.set(catalog.facets.categoryCounts);
  }

  private buildAttributeFilters(): CatalogAttributeFilter[] {
    return this.filterableAttributes().flatMap<CatalogAttributeFilter>((attribute) => {
      const draft = this.attributeFilterDrafts()[attribute.id];
      if (!draft) return [];

      if (attribute.attributeType?.valueType === 'NUMBER') {
        const min = this.parseOptionalNumber(draft.min);
        const max = this.parseOptionalNumber(draft.max);
        if (min === undefined && max === undefined) return [];
        return [{ categoryAttributeId: attribute.id, min, max }];
      }

      if (attribute.attributeType?.valueType === 'BOOLEAN') {
        if (draft.value !== 'true' && draft.value !== 'false') return [];
        return [{ categoryAttributeId: attribute.id, boolean: draft.value === 'true' }];
      }

      const value = draft.value?.trim();
      if (!value) return [];

      if (attribute.attributeType?.valueType === 'SINGLE_SELECT') {
        return [{ categoryAttributeId: attribute.id, value }];
      }

      return [{ categoryAttributeId: attribute.id, text: value }];
    });
  }

  private parseOptionalNumber(value?: string): number | undefined {
    if (value === undefined || value.trim() === '') return undefined;
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : undefined;
  }
}

interface Facet {
  key: string;
  label: string;
  count: number;
}

function provinceOf(asset: Asset): string | null {
  return listingArea(asset)?.code.slice(0, 2) ?? null;
}

function countBy<T>(
  items: T[],
  keyOf: (item: T) => string | null | undefined,
  labelOf: (item: T) => string,
): Facet[] {
  const facets = new Map<string, Facet>();
  for (const item of items) {
    const key = keyOf(item);
    if (!key) continue;
    const facet = facets.get(key);
    if (facet) facet.count += 1;
    else facets.set(key, { key, label: labelOf(item), count: 1 });
  }
  return [...facets.values()].sort(
    (left, right) => right.count - left.count || left.label.localeCompare(right.label, 'id'),
  );
}

function toggled(current: ReadonlySet<string>, key: string): ReadonlySet<string> {
  const next = new Set(current);
  if (next.has(key)) next.delete(key);
  else next.add(key);
  return next;
}

function lastPart(location: string | null | undefined): string {
  const parts = (location || '').split(',');
  return parts[parts.length - 1].trim();
}
