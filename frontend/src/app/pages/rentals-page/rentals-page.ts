import { DatePipe, DecimalPipe } from '@angular/common';
import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import {
  LucideArrowRight,
  LucideBoxes,
  LucideCalendarDays,
  LucideCheckCircle2,
  LucideFileText,
  LucideMapPin,
  LucideRefreshCw,
  LucideSearch,
  LucideTruck,
  LucideUsers,
  LucideWarehouse,
  LucideX,
} from '@lucide/angular';

import { Asset, AssetType, Availability, AvailabilityAsset } from '../../core/models';
import { listingImageUrl } from '../../core/listing-media';
import { AvailableSlotFilters, RentalApiService } from '../../core/rental-api.service';
import { SessionService } from '../../core/session.service';
import { WorkspaceStoreService } from '../../core/workspace-store.service';
import { RentalFlowSteps } from '../../shared/rental-flow-steps/rental-flow-steps';

type SortMode = 'SOONEST' | 'PRICE_ASC' | 'PRICE_DESC';

interface CatalogFilters {
  query: string;
  assetType: AssetType | '';
  startFrom: string;
  maxPrice?: number;
}

interface RentalListing {
  asset: AvailabilityAsset;
  slots: Availability[];
  nextSlot: Availability;
  minimumPriceSlot: Availability;
  minimumPrice: number;
}

@Component({
  selector: 'app-rentals-page',
  imports: [
    DatePipe,
    DecimalPipe,
    ReactiveFormsModule,
    RouterLink,
    LucideArrowRight,
    LucideBoxes,
    LucideCalendarDays,
    LucideCheckCircle2,
    LucideFileText,
    LucideMapPin,
    LucideRefreshCw,
    LucideSearch,
    LucideTruck,
    LucideUsers,
    LucideWarehouse,
    LucideX,
    RentalFlowSteps,
  ],
  templateUrl: './rentals-page.html',
  styleUrl: './rentals-page.scss',
})
export class RentalsPage implements OnInit {
  private readonly fb = inject(FormBuilder);
  private readonly rentalApi = inject(RentalApiService);
  private readonly session = inject(SessionService);
  private readonly store = inject(WorkspaceStoreService);

  readonly slots = signal<Availability[]>([]);
  readonly filters = signal<CatalogFilters>({ query: '', assetType: '', startFrom: '' });
  readonly sortMode = signal<SortMode>('SOONEST');
  readonly loading = signal(false);
  readonly error = signal<string | null>(null);
  readonly listingImageUrl = listingImageUrl;

  readonly filterForm = this.fb.nonNullable.group({
    query: [''],
    assetType: [''],
    startFrom: [''],
    maxPrice: [''],
  });

  readonly listings = computed(() => {
    const groups = new Map<string, RentalListing>();
    const filters = this.filters();

    for (const slot of this.slots()) {
      const asset = slot.asset || this.resolveDemoAsset(slot.assetId);

      if (!asset || !this.matchesLocalFilters(asset, slot, filters)) {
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

  readonly activeFilterCount = computed(() => {
    const value = this.filters();
    return [value.query, value.assetType, value.startFrom, value.maxPrice].filter(Boolean).length;
  });

  ngOnInit(): void {
    this.load();
  }

  load(): void {
    this.error.set(null);

    if (this.session.mode() === 'demo') {
      this.slots.set(this.store.availabilities().filter((slot) => slot.status === 'AVAILABLE'));
      return;
    }

    this.loading.set(true);
    this.rentalApi.listAvailableSlots(this.toApiFilters()).subscribe({
      next: (result) => {
        this.slots.set(result.items);
        this.loading.set(false);
      },
      error: (error) => {
        this.error.set(error?.error?.message || 'Katalog sewa belum dapat dimuat.');
        this.loading.set(false);
      },
    });
  }

  applyFilters(): void {
    const value = this.filterForm.getRawValue();
    const maxPrice = value.maxPrice ? Number(value.maxPrice) : undefined;

    this.filters.set({
      query: value.query.trim(),
      assetType: value.assetType as AssetType | '',
      startFrom: value.startFrom,
      maxPrice: Number.isFinite(maxPrice) ? maxPrice : undefined,
    });
    this.load();
  }

  clearFilters(): void {
    this.filterForm.reset({ query: '', assetType: '', startFrom: '', maxPrice: '' });
    this.filters.set({ query: '', assetType: '', startFrom: '' });
    this.load();
  }

  changeSort(value: string): void {
    this.sortMode.set(value as SortMode);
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

  durationHours(slot: Availability): number {
    return Math.max(
      1,
      Math.round((new Date(slot.endAt).getTime() - new Date(slot.startAt).getTime()) / 3_600_000),
    );
  }

  private resolveDemoAsset(assetId: string): AvailabilityAsset | null {
    return (this.store.assets().find((asset) => asset.id === assetId) as Asset | undefined) || null;
  }

  private matchesLocalFilters(
    asset: AvailabilityAsset,
    slot: Availability,
    filters: CatalogFilters,
  ): boolean {
    if (filters.assetType && asset.assetType !== filters.assetType) return false;
    if (
      filters.startFrom &&
      new Date(slot.startAt).getTime() < new Date(filters.startFrom).getTime()
    )
      return false;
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

  private toApiFilters(): AvailableSlotFilters {
    const value = this.filters();
    const filters: AvailableSlotFilters = { limit: 100 };

    if (value.assetType) filters.assetType = value.assetType;
    if (value.startFrom) filters.startFrom = new Date(value.startFrom).toISOString();
    if (value.maxPrice !== undefined) filters.maxPrice = value.maxPrice;

    return filters;
  }
}
