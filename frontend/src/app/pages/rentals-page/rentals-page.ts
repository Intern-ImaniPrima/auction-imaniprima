import { NgTemplateOutlet } from '@angular/common';
import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import {
  LucideArrowRight,
  LucideBadgeCheck,
  LucideCalendarCheck,
  LucideImage,
  LucideListFilter,
  LucideMapPin,
  LucideMegaphone,
  LucideRefreshCw,
  LucideSearch,
  LucideX,
} from '@lucide/angular';
import { finalize, forkJoin } from 'rxjs';

import { activeCategoryAttributes } from '../../core/category-attributes';
import { listingThumbnailUrl } from '../../core/listing-media';
import { MarketApiService } from '../../core/market-api.service';
import { Asset, AssetType, Availability, Category, CategoryAttribute } from '../../core/models';
import { rentalDurationUnitLabel } from '../../core/rental-booking';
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

import { InfiniteScrollDirective } from '../../shared/infinite-scroll.directive';
import { MoneyPipe } from '../../shared/money.pipe';

type SortMode = 'SOONEST' | 'PRICE_ASC' | 'PRICE_DESC';

interface CatalogFilters {
  query: string;
  categoryId: string;
  startFrom: string;
  maxPrice?: number;
  attributeFilters: CatalogAttributeFilter[];
}

interface AttributeFilterDraft {
  value?: string;
  min?: string;
  max?: string;
}

interface ListingHighlight {
  label: string;
  value: string;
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
    InfiniteScrollDirective,
    MoneyPipe,
    NgTemplateOutlet,
    ReactiveFormsModule,
    RouterLink,
    LucideArrowRight,
    LucideBadgeCheck,
    LucideCalendarCheck,
    LucideImage,
    LucideListFilter,
    LucideMapPin,
    LucideMegaphone,
    LucideRefreshCw,
    LucideSearch,
    LucideX,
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
  readonly infiniteScrollSupported = InfiniteScrollDirective.supported;
  readonly loadFailed = signal(false);
  readonly error = signal<string | null>(null);
  readonly listingImageUrl = listingThumbnailUrl;

  readonly filterForm = this.fb.nonNullable.group({
    query: [''],
    categoryId: [''],
    startFrom: [''],
    maxPrice: [''],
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

    const listings = [...groups.values()];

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
  readonly nextListingBatchSize = computed(() =>
    Math.min(this.pageSize, this.remainingListingCount()),
  );
  readonly resultTotal = computed(() =>
    this.session.mode() === 'demo' ? this.listings().length : this.catalogTotal(),
  );

  readonly activeFilterCount = computed(() => {
    const value = this.filters();
    return (
      [value.query, value.categoryId, value.startFrom, value.maxPrice].filter(Boolean).length +
      value.attributeFilters.length
    );
  });

  durationUnitLabel(asset: Asset): string {
    return rentalDurationUnitLabel(asset.category?.durationUnit);
  }

  ngOnInit(): void {
    this.load();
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

  applyFilters(): void {
    this.mobileFiltersOpen.set(false);
    const value = this.filterForm.getRawValue();
    const maxPrice = value.maxPrice ? Number(value.maxPrice) : undefined;

    this.filters.set({
      query: value.query.trim(),
      categoryId: value.categoryId,
      startFrom: value.startFrom,
      maxPrice: Number.isFinite(maxPrice) ? maxPrice : undefined,
      attributeFilters: value.categoryId ? this.buildAttributeFilters() : [],
    });
    this.load();
  }

  clearFilters(): void {
    this.filterForm.reset({ query: '', categoryId: '', startFrom: '', maxPrice: '' });
    this.selectedCategoryId.set('');
    this.attributeFilterDrafts.set({});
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

  assetTypeLabel(type: AssetType): string {
    const labels: Record<AssetType, string> = {
      DOCUMENT_HANDLING: 'Penanganan Dokumen',
      COURIER_SERVICE: 'Layanan Kurir',
      VEHICLE: 'Kendaraan',
      WAREHOUSE: 'Gudang',
      MANPOWER: 'Tenaga Kerja',
      OTHER: 'Layanan Lain',
    };

    return labels[type];
  }

  categoryLabel(asset: Asset): string {
    return asset.category?.name || this.assetTypeLabel(asset.assetType);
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

  availabilityDayLabel(value: string): string {
    const target = new Date(value);
    const today = new Date();
    const dayStart = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime();
    const targetStart = new Date(
      target.getFullYear(),
      target.getMonth(),
      target.getDate(),
    ).getTime();
    const dayDifference = Math.round((targetStart - dayStart) / 86_400_000);

    if (dayDifference <= 0) return 'hari ini';
    if (dayDifference === 1) return 'besok';

    return new Intl.DateTimeFormat('id-ID', { day: 'numeric', month: 'short' }).format(target);
  }

  listingHighlights(asset: Asset): ListingHighlight[] {
    const attributes = (asset.attributeValues || [])
      .map((attributeValue) => {
        const definition =
          attributeValue.categoryAttribute ||
          this.categories()
            .flatMap((category) => category.attributes || [])
            .find((attribute) => attribute.id === attributeValue.categoryAttributeId);

        if (!definition) return null;

        return {
          label: definition.label,
          value: this.formatAttributeValue(attributeValue.value),
          sortOrder: definition.sortOrder,
        };
      })
      .filter(
        (value): value is ListingHighlight & { sortOrder: number } =>
          value !== null && value.value !== '',
      )
      .sort((left, right) => left.sortOrder - right.sortOrder)
      .slice(0, 2)
      .map(({ label, value }) => ({ label, value }));

    if (attributes.length > 0) return attributes;

    const fallback: ListingHighlight[] = [];
    if (asset.capacityValue !== null && asset.capacityValue !== undefined) {
      fallback.push({
        label: 'Kapasitas',
        value: `${asset.capacityValue}${asset.capacityUnit ? ` ${asset.capacityUnit}` : ''}`,
      });
    }
    if (asset.serviceArea) fallback.push({ label: 'Area layanan', value: asset.serviceArea });
    return fallback.slice(0, 2);
  }

  durationHours(slot: Availability): number {
    return Math.max(
      1,
      Math.round((new Date(slot.endAt).getTime() - new Date(slot.startAt).getTime()) / 3_600_000),
    );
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
    if (value.maxPrice !== undefined) filters.maxPrice = value.maxPrice;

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

  private formatAttributeValue(value: unknown): string {
    if (value === null || value === undefined || value === '') return '';
    if (typeof value === 'boolean') return value ? 'Tersedia' : 'Tidak tersedia';
    if (Array.isArray(value)) return value.map(String).join(', ');
    if (typeof value === 'object') return JSON.stringify(value);

    const text = String(value).replaceAll('_', ' ').trim();
    if (text === text.toUpperCase()) {
      return text.toLowerCase().replace(/\b\w/g, (character) => character.toUpperCase());
    }
    return text;
  }
}
