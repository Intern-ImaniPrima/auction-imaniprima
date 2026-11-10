import { NgTemplateOutlet } from '@angular/common';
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
import { WorkspaceStoreService } from '../../core/workspace-store.service';

import { listingArea } from '../../core/listing-location';
import { REGION_POINTS } from '../../core/region-points';
import { Showcase, ShowcaseSide, ShowcaseSlide } from '../../shared/showcase/showcase';
import { listingImageUrl } from '../../core/listing-media';
import { rentalDurationUnitLabel } from '../../core/rental-booking';
import { MoneyPipe } from '../../shared/money.pipe';
import { LoadMore } from '../../shared/load-more/load-more';
import { PriceRange, PriceRangeValue } from '../../shared/price-range/price-range';
import { RentalListingCard } from '../../shared/rental-listing-card/rental-listing-card';

type SortMode = 'SOONEST' | 'PRICE_ASC' | 'PRICE_DESC';

interface CatalogFilters {
  query: string;
  categoryId: string;
  startFrom: string;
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
  ],
  templateUrl: './rentals-page.html',
  styleUrl: './rentals-page.scss',
})
export class RentalsPage implements OnInit {
  // 12 fills complete rows in the 1, 2 and 3 column grids.
  readonly pageSize = 12;
  readonly mobileFiltersOpen = signal(false);
  private readonly fb = inject(FormBuilder);
  private readonly marketApi = inject(MarketApiService);
  private readonly rentalApi = inject(RentalApiService);
  private readonly session = inject(SessionService);
  private readonly store = inject(WorkspaceStoreService);
  private readonly route = inject(ActivatedRoute);
  private readonly destroyRef = inject(DestroyRef);
  private readonly money = new MoneyPipe();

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

  readonly filterForm = this.fb.nonNullable.group({
    query: [''],
    categoryId: [''],
    startFrom: [''],
  });

  readonly visibleCategories = computed(() => {
    const counts = this.browseCategoryCounts();
    if (this.session.mode() === 'demo' || counts === null) return this.categories();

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
  readonly facetPrices = computed(() =>
    this.session.mode() === 'demo'
      ? this.facetPool().map(({ slots }) => Math.min(...slots.map((slot) => slot.priceAmount || 0)))
      : (this.catalogFacets().listingPrices ?? []),
  );
  readonly provinceFacets = computed<Facet[]>(() => {
    const counts = this.catalogFacets().provinceCounts;
    if (this.session.mode() === 'demo' || !counts) {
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
  readonly priceValue = computed<PriceRangeValue>(() => ({
    min: this.filters().minPrice,
    max: this.filters().maxPrice,
  }));

  readonly catalogAssetsById = computed(
    () => new Map(this.catalogAssets().map((asset) => [asset.id, asset])),
  );

  readonly listings = computed(() => {
    const groups = new Map<string, RentalListing>();
    const filters = this.filters();

    for (const slot of this.slots()) {
      const asset =
        this.catalogAssetsById().get(slot.assetId) || this.resolveDemoAsset(slot.assetId);

      if (
        !asset ||
        (this.session.mode() === 'demo' && !this.matchesLocalFilters(asset, slot, filters))
      ) {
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

    const provinces = this.provinceCodes();
    const listings = [...groups.values()].filter(
      ({ asset }) =>
        this.session.mode() !== 'demo' ||
        provinces.size === 0 ||
        provinces.has(provinceOf(asset) ?? ''),
    );

    return listings.sort((left, right) => {
      if (this.sortMode() === 'PRICE_ASC') return left.minimumPrice - right.minimumPrice;
      if (this.sortMode() === 'PRICE_DESC') return right.minimumPrice - left.minimumPrice;
      return new Date(left.nextSlot.startAt).getTime() - new Date(right.nextSlot.startAt).getTime();
    });
  });

  readonly visibleListings = computed(() =>
    this.session.mode() === 'demo'
      ? this.listings().slice(0, this.visibleCount())
      : this.listings(),
  );
  readonly remainingListingCount = computed(() => {
    if (this.session.mode() === 'demo') {
      return Math.max(0, this.listings().length - this.visibleCount());
    }

    return Math.max(0, this.catalogTotal() - this.catalogAssets().length);
  });
  readonly resultTotal = computed(() =>
    this.session.mode() === 'demo' ? this.listings().length : this.catalogTotal(),
  );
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
        chip: `${asset.category?.name ?? 'Listing'} · ${lastPart(asset.baseLocation)}`,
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
      this.provinceCodes().size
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
    this.error.set(null);
    this.loadFailed.set(false);
    this.visibleCount.set(this.pageSize);
    this.catalogPage.set(1);
    this.catalogTotal.set(0);

    if (this.session.mode() === 'demo') {
      this.categories.set(
        this.store.categories().filter((category) => category.status === 'ACTIVE'),
      );
      this.catalogAssets.set(this.store.assets().filter((asset) => asset.status === 'ACTIVE'));
      this.slots.set(this.store.availabilities().filter((slot) => slot.status === 'AVAILABLE'));
      this.catalogTotal.set(this.catalogAssets().length);
      return;
    }

    this.loading.set(true);
    forkJoin({
      categories: this.marketApi.listCategories(),
      catalog: this.rentalApi.listCatalog(this.toCatalogFilters(1)),
    })
      .pipe(finalize(() => this.loading.set(false)))
      .subscribe({
        next: ({ categories, catalog }) => {
          this.categories.set(categories.items.filter((category) => category.status === 'ACTIVE'));
          this.applyCatalogPage(catalog, false);
        },
        error: (error) => {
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
    this.filters.update((current) => ({ ...current, minPrice: range.min, maxPrice: range.max }));
    this.load();
  }

  clearProvinces(): void {
    this.provinceCodes.set(new Set());
    this.load();
  }

  toggleProvince(code: string): void {
    this.provinceCodes.update((current) => toggled(current, code));
    this.load();
  }

  applyFilters(): void {
    this.mobileFiltersOpen.set(false);
    const value = this.filterForm.getRawValue();

    this.filters.update((current) => ({
      ...current,
      query: value.query.trim(),
      categoryId: value.categoryId,
      startFrom: value.startFrom,
      attributeFilters: value.categoryId ? this.buildAttributeFilters() : [],
    }));
    this.load();
  }

  clearFilters(): void {
    this.filterForm.reset({ query: '', categoryId: '', startFrom: '' });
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
    if (this.session.mode() === 'demo') {
      this.visibleCount.update((count) => Math.min(count + this.pageSize, this.listings().length));
      return;
    }

    if (this.loadingMore() || this.remainingListingCount() === 0) return;

    this.loadingMore.set(true);
    this.loadMoreFailed.set(false);
    this.error.set(null);
    this.rentalApi
      .listCatalog(this.toCatalogFilters(this.catalogPage() + 1))
      .pipe(finalize(() => this.loadingMore.set(false)))
      .subscribe({
        next: (catalog) => this.applyCatalogPage(catalog, true),
        error: (error) => {
          // Stop automatic retries; the buyer retries with the button.
          this.loadMoreFailed.set(true);
          this.error.set(error?.error?.message || 'Listing berikutnya belum dapat dimuat.');
        },
      });
  }

  listingCountForCategory(categoryId: string): number {
    if (this.session.mode() !== 'demo') {
      const counts = this.selectedCategoryId()
        ? this.browseCategoryCounts() || this.catalogFacets().categoryCounts
        : this.catalogFacets().categoryCounts;
      return counts[categoryId] || 0;
    }

    return this.listings().filter(
      (listing) => (listing.asset.categoryId || listing.asset.category?.id) === categoryId,
    ).length;
  }

  private resolveDemoAsset(assetId: string): Asset | null {
    if (this.session.mode() !== 'demo') return null;
    return this.store.assets().find((asset) => asset.id === assetId) || null;
  }

  private matchesLocalFilters(asset: Asset, slot: Availability, filters: CatalogFilters): boolean {
    const earliestStart = Math.max(
      Date.now(),
      filters.startFrom ? new Date(filters.startFrom).getTime() : 0,
    );
    if (new Date(slot.endAt).getTime() <= earliestStart) return false;
    const categoryId = asset.categoryId || asset.category?.id;
    if (filters.categoryId && categoryId !== filters.categoryId) return false;
    if (!filters.attributeFilters.every((filter) => this.matchesAttributeFilter(asset, filter))) {
      return false;
    }
    if (filters.maxPrice !== undefined && (slot.priceAmount || 0) > filters.maxPrice) return false;
    if (filters.minPrice !== undefined && (slot.priceAmount || 0) < filters.minPrice) return false;

    if (filters.query) {
      const needle = filters.query.toLowerCase();
      const haystack = [
        asset.name,
        asset.description,
        asset.baseLocation,
        asset.serviceArea,
        asset.owner?.name,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return haystack.includes(needle);
    }

    return true;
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
    if (value.startFrom) filters.startFrom = new Date(value.startFrom).toISOString();
    if (value.minPrice !== undefined) filters.minPrice = value.minPrice;
    if (value.maxPrice !== undefined) filters.maxPrice = value.maxPrice;
    if (this.provinceCodes().size) filters.provinceCodes = [...this.provinceCodes()].sort();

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

  private matchesAttributeFilter(asset: Asset, filter: CatalogAttributeFilter): boolean {
    const storedValue = asset.attributeValues?.find(
      (value) => value.categoryAttributeId === filter.categoryAttributeId,
    );
    const rawValue =
      storedValue?.value ?? this.legacyAttributeValue(asset, filter.categoryAttributeId);

    if (filter.min !== undefined || filter.max !== undefined || filter.number !== undefined) {
      const numericValue = storedValue?.normalizedNumber ?? Number(rawValue);
      if (!Number.isFinite(numericValue)) return false;
      if (filter.number !== undefined && numericValue !== filter.number) return false;
      if (filter.min !== undefined && numericValue < filter.min) return false;
      if (filter.max !== undefined && numericValue > filter.max) return false;
      return true;
    }

    if (filter.boolean !== undefined) {
      const booleanValue =
        storedValue?.normalizedBoolean ??
        (typeof rawValue === 'boolean' ? rawValue : String(rawValue).toLowerCase() === 'true');
      return booleanValue === filter.boolean;
    }

    const normalizedValue = (storedValue?.normalizedText || String(rawValue ?? ''))
      .trim()
      .toLowerCase();
    if (filter.value !== undefined) {
      return normalizedValue === String(filter.value).trim().toLowerCase();
    }
    if (filter.text !== undefined) {
      return normalizedValue.includes(filter.text.trim().toLowerCase());
    }

    return true;
  }

  private legacyAttributeValue(asset: Asset, attributeId: string): unknown {
    const attribute = this.categories()
      .flatMap((category) => category.attributes || [])
      .find((item) => item.id === attributeId);

    if (attribute?.attributeType?.valueType === 'NUMBER') return asset.capacityValue;
    if (attribute?.attributeType?.valueType === 'LOCATION') {
      return asset.serviceArea || asset.baseLocation;
    }
    return undefined;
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
