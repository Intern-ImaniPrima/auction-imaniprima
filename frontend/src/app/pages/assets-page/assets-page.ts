import { DatePipe, DecimalPipe } from '@angular/common';
import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import {
  LucideArchive,
  LucideBoxes,
  LucideCalendarDays,
  LucideCheckCircle2,
  LucideClock3,
  LucideFileText,
  LucideMapPin,
  LucidePlus,
  LucideRefreshCw,
  LucideSearch,
  LucideSend,
  LucideTruck,
  LucideUsers,
  LucideWarehouse,
  LucideX
} from '@lucide/angular';
import { Observable, catchError, finalize, forkJoin, of, switchMap, tap } from 'rxjs';

import {
  Asset,
  AssetStatus,
  Availability,
  Category,
  CategoryAttribute,
  PageResult
} from '../../core/models';
import {
  CreateListingPayload,
  SellerApiService
} from '../../core/seller-api.service';

type SellerTab = 'LISTINGS' | 'SCHEDULES';
type ListingStatusFilter = AssetStatus | 'ALL';

function toLocalDateTime(daysFromNow: number, hour: number): string {
  const date = new Date();
  date.setDate(date.getDate() + daysFromNow);
  date.setHours(hour, 0, 0, 0);
  const pad = (value: number) => String(value).padStart(2, '0');

  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

@Component({
  selector: 'app-assets-page',
  imports: [
    DatePipe,
    DecimalPipe,
    ReactiveFormsModule,
    LucideArchive,
    LucideBoxes,
    LucideCalendarDays,
    LucideCheckCircle2,
    LucideClock3,
    LucideFileText,
    LucideMapPin,
    LucidePlus,
    LucideRefreshCw,
    LucideSearch,
    LucideSend,
    LucideTruck,
    LucideUsers,
    LucideWarehouse,
    LucideX
  ],
  templateUrl: './assets-page.html',
  styleUrl: './assets-page.scss'
})
export class AssetsPage implements OnInit {
  private readonly fb = inject(FormBuilder);
  private readonly api = inject(SellerApiService);

  readonly activeTab = signal<SellerTab>('LISTINGS');
  readonly assets = signal<Asset[]>([]);
  readonly categories = signal<Category[]>([]);
  readonly availabilityByAsset = signal<Record<string, Availability[]>>({});
  readonly loading = signal(true);
  readonly action = signal<string | null>(null);
  readonly error = signal<string | null>(null);
  readonly notice = signal<string | null>(null);
  readonly query = signal('');
  readonly statusFilter = signal<ListingStatusFilter>('ALL');
  readonly selectedAssetId = signal<string | null>(null);
  readonly selectedCategoryId = signal('');
  readonly attributeValues = signal<Record<string, unknown>>({});
  readonly listingFormSubmitted = signal(false);
  readonly showListingCreator = signal(false);
  readonly showScheduleCreator = signal(false);
  readonly archiveConfirmationId = signal<string | null>(null);
  readonly cancelSlotConfirmationId = signal<string | null>(null);

  readonly listingForm = this.fb.nonNullable.group({
    name: ['', [Validators.required, Validators.minLength(2), Validators.maxLength(160)]],
    description: ['', [Validators.maxLength(1000)]],
    categoryId: ['', [Validators.required]],
    baseLocation: ['', [Validators.required, Validators.minLength(2), Validators.maxLength(180)]],
    serviceArea: ['', [Validators.maxLength(300)]]
  });

  readonly scheduleForm = this.fb.nonNullable.group({
    startAt: [toLocalDateTime(1, 9), [Validators.required]],
    endAt: [toLocalDateTime(1, 17), [Validators.required]],
    priceAmount: [0, [Validators.required, Validators.min(0)]],
    currency: ['IDR', [Validators.required, Validators.minLength(3), Validators.maxLength(3)]],
    status: ['AVAILABLE' as 'AVAILABLE' | 'BLOCKED', [Validators.required]],
    notes: ['', [Validators.maxLength(1000)]]
  });

  readonly selectedCategory = computed(() =>
    this.categories().find((category) => category.id === this.selectedCategoryId()) || null
  );
  readonly selectedAsset = computed(() =>
    this.assets().find((asset) => asset.id === this.selectedAssetId()) || null
  );
  readonly selectedAvailabilities = computed(() => {
    const assetId = this.selectedAssetId();
    if (!assetId) return [];

    return [...(this.availabilityByAsset()[assetId] || [])].sort(
      (left, right) => new Date(left.startAt).getTime() - new Date(right.startAt).getTime()
    );
  });
  readonly filteredAssets = computed(() => {
    const query = this.query().trim().toLowerCase();
    const status = this.statusFilter();

    return this.assets().filter((asset) => {
      const matchesStatus = status === 'ALL' || asset.status === status;
      const searchable = [
        asset.name,
        asset.description,
        asset.category?.name,
        asset.baseLocation,
        asset.serviceArea
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();

      return matchesStatus && (!query || searchable.includes(query));
    });
  });
  readonly summary = computed(() => {
    const assets = this.assets();
    const allSlots = Object.values(this.availabilityByAsset()).flat();

    return {
      total: assets.length,
      active: assets.filter((asset) => asset.status === 'ACTIVE').length,
      review: assets.filter((asset) => asset.status === 'PENDING_APPROVAL').length,
      draft: assets.filter((asset) => ['DRAFT', 'REJECTED', 'INACTIVE'].includes(asset.status)).length,
      availableSlots: allSlots.filter((slot) => slot.status === 'AVAILABLE').length
    };
  });

  ngOnInit(): void {
    this.load();
  }

  load(): void {
    this.loading.set(true);
    this.error.set(null);

    forkJoin({
      assets: this.api.listMyListings(),
      categories: this.api.listCategories()
    })
      .pipe(
        tap(({ assets, categories }) => {
          this.assets.set(assets.items);
          this.categories.set(categories.items);

          if (!this.selectedAssetId() || !assets.items.some((asset) => asset.id === this.selectedAssetId())) {
            this.selectedAssetId.set(assets.items[0]?.id || null);
          }
        }),
        switchMap(({ assets }) => this.loadAvailabilityRequests(assets.items)),
        finalize(() => this.loading.set(false))
      )
      .subscribe({
        next: (result) => {
          const availabilityMap = Object.fromEntries(
            Object.entries(result).map(([assetId, response]) => [assetId, response.items])
          );
          this.availabilityByAsset.set(availabilityMap);
        },
        error: (error) => this.error.set(this.errorMessage(error, 'Workspace Seller belum dapat dimuat.'))
      });
  }

  setTab(tab: SellerTab): void {
    this.activeTab.set(tab);
    this.clearFeedback();
  }

  updateQuery(event: Event): void {
    this.query.set((event.target as HTMLInputElement).value);
  }

  updateStatusFilter(event: Event): void {
    this.statusFilter.set((event.target as HTMLSelectElement).value as ListingStatusFilter);
  }

  selectAsset(assetId: string): void {
    this.selectedAssetId.set(assetId);
    this.cancelSlotConfirmationId.set(null);
  }

  manageSchedules(assetId: string): void {
    this.selectAsset(assetId);
    this.setTab('SCHEDULES');
  }

  openListingForm(): void {
    this.listingForm.reset({
      name: '',
      description: '',
      categoryId: '',
      baseLocation: '',
      serviceArea: ''
    });
    this.selectedCategoryId.set('');
    this.attributeValues.set({});
    this.listingFormSubmitted.set(false);
    this.clearFeedback();
    this.showListingCreator.set(true);
  }

  closeListingForm(): void {
    if (this.action() !== 'CREATE_LISTING') this.showListingCreator.set(false);
  }

  chooseCategory(event: Event): void {
    const categoryId = (event.target as HTMLSelectElement).value;
    this.listingForm.controls.categoryId.setValue(categoryId);
    this.selectedCategoryId.set(categoryId);
    this.attributeValues.set({});
  }

  updateAttribute(attribute: CategoryAttribute, event: Event): void {
    const target = event.target as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
    const valueType = attribute.attributeType?.valueType;
    let value: unknown = target.value;

    if (valueType === 'NUMBER') value = target.value === '' ? undefined : Number(target.value);
    if (valueType === 'BOOLEAN') value = (target as HTMLInputElement).checked;

    this.attributeValues.update((current) => {
      const next = { ...current };
      if (value === undefined || value === '') delete next[attribute.id];
      else next[attribute.id] = value;
      return next;
    });
  }

  attributeValue(attributeId: string): unknown {
    return this.attributeValues()[attributeId];
  }

  attributeOptions(attribute: CategoryAttribute): string[] {
    const values = attribute.options?.['values'];
    return Array.isArray(values) ? values.map(String) : [];
  }

  attributeInvalid(attribute: CategoryAttribute): boolean {
    if (!this.listingFormSubmitted() || !attribute.isRequired) return false;
    const value = this.attributeValue(attribute.id);
    return value === undefined || value === null || value === '';
  }

  createListing(): void {
    this.listingFormSubmitted.set(true);
    this.listingForm.markAllAsTouched();

    const category = this.selectedCategory();
    if (this.listingForm.invalid || !category || !this.dynamicAttributesValid(category)) return;

    let attributeValues: CreateListingPayload['attributeValues'];
    try {
      attributeValues = (category.attributes || [])
        .filter((attribute) => this.attributeValue(attribute.id) !== undefined)
        .map((attribute) => ({
          categoryAttributeId: attribute.id,
          value: this.normalizedAttributeValue(attribute, this.attributeValue(attribute.id))
        }));
    } catch {
      this.error.set('Nilai atribut JSON belum menggunakan format yang valid.');
      return;
    }

    const value = this.listingForm.getRawValue();
    const matchingAssetType = this.assets().find((asset) => asset.categoryId === category.id)?.assetType || 'OTHER';
    this.action.set('CREATE_LISTING');
    this.clearFeedback();

    this.api
      .createListing({
        name: value.name.trim(),
        description: value.description.trim() || undefined,
        categoryId: category.id,
        assetType: matchingAssetType,
        baseLocation: value.baseLocation.trim(),
        serviceArea: value.serviceArea.trim() || undefined,
        attributeValues
      })
      .pipe(finalize(() => this.action.set(null)))
      .subscribe({
        next: (asset) => {
          this.assets.update((assets) => [asset, ...assets]);
          this.availabilityByAsset.update((map) => ({ ...map, [asset.id]: [] }));
          this.selectedAssetId.set(asset.id);
          this.showListingCreator.set(false);
          this.notice.set(`Draft “${asset.name}” berhasil dibuat.`);
        },
        error: (error) => this.error.set(this.errorMessage(error, 'Listing belum berhasil dibuat.'))
      });
  }

  submitListing(asset: Asset): void {
    const action = `SUBMIT:${asset.id}`;
    this.action.set(action);
    this.clearFeedback();

    this.api
      .submitListing(asset.id)
      .pipe(finalize(() => this.action.set(null)))
      .subscribe({
        next: (updated) => {
          this.replaceAsset(updated);
          this.notice.set(
            updated.status === 'ACTIVE'
              ? `Listing “${updated.name}” sudah aktif.`
              : `Listing “${updated.name}” sudah dikirim untuk ditinjau.`
          );
        },
        error: (error) => this.error.set(this.errorMessage(error, 'Listing belum dapat dikirim.'))
      });
  }

  confirmArchive(assetId: string): void {
    this.archiveConfirmationId.set(assetId);
  }

  archiveListing(asset: Asset): void {
    const action = `ARCHIVE:${asset.id}`;
    this.action.set(action);
    this.clearFeedback();

    this.api
      .archiveListing(asset.id)
      .pipe(finalize(() => this.action.set(null)))
      .subscribe({
        next: (updated) => {
          this.replaceAsset(updated);
          this.archiveConfirmationId.set(null);
          this.notice.set(`Listing “${updated.name}” telah diarsipkan.`);
        },
        error: (error) => this.error.set(this.errorMessage(error, 'Listing belum dapat diarsipkan.'))
      });
  }

  openScheduleForm(): void {
    const asset = this.selectedAsset();
    if (!asset || asset.status === 'ARCHIVED') return;

    this.scheduleForm.reset({
      startAt: toLocalDateTime(1, 9),
      endAt: toLocalDateTime(1, 17),
      priceAmount: 0,
      currency: 'IDR',
      status: 'AVAILABLE',
      notes: ''
    });
    this.clearFeedback();
    this.showScheduleCreator.set(true);
  }

  closeScheduleForm(): void {
    if (this.action() !== 'CREATE_SCHEDULE') this.showScheduleCreator.set(false);
  }

  createSchedule(): void {
    const asset = this.selectedAsset();
    this.scheduleForm.markAllAsTouched();
    if (!asset || this.scheduleForm.invalid) return;

    const value = this.scheduleForm.getRawValue();
    if (new Date(value.endAt) <= new Date(value.startAt)) {
      this.error.set('Waktu selesai harus setelah waktu mulai.');
      return;
    }

    this.action.set('CREATE_SCHEDULE');
    this.clearFeedback();
    this.api
      .createAvailability(asset.id, {
        startAt: new Date(value.startAt).toISOString(),
        endAt: new Date(value.endAt).toISOString(),
        priceAmount: value.priceAmount,
        currency: value.currency.toUpperCase(),
        status: value.status,
        notes: value.notes.trim() || undefined
      })
      .pipe(finalize(() => this.action.set(null)))
      .subscribe({
        next: (availability) => {
          this.availabilityByAsset.update((map) => ({
            ...map,
            [asset.id]: [...(map[asset.id] || []), availability]
          }));
          this.showScheduleCreator.set(false);
          this.notice.set('Jadwal baru berhasil ditambahkan.');
        },
        error: (error) => this.error.set(this.errorMessage(error, 'Jadwal belum berhasil ditambahkan.'))
      });
  }

  confirmCancelSlot(availabilityId: string): void {
    this.cancelSlotConfirmationId.set(availabilityId);
  }

  cancelSchedule(availability: Availability): void {
    const asset = this.selectedAsset();
    if (!asset) return;

    const action = `CANCEL_SLOT:${availability.id}`;
    this.action.set(action);
    this.clearFeedback();
    this.api
      .cancelAvailability(asset.id, availability.id)
      .pipe(finalize(() => this.action.set(null)))
      .subscribe({
        next: (updated) => {
          this.availabilityByAsset.update((map) => ({
            ...map,
            [asset.id]: (map[asset.id] || []).map((slot) => (slot.id === updated.id ? updated : slot))
          }));
          this.cancelSlotConfirmationId.set(null);
          this.notice.set('Jadwal telah dibatalkan.');
        },
        error: (error) => this.error.set(this.errorMessage(error, 'Jadwal belum dapat dibatalkan.'))
      });
  }

  canSubmit(asset: Asset): boolean {
    return ['DRAFT', 'REJECTED', 'INACTIVE'].includes(asset.status);
  }

  slotCount(assetId: string): number {
    return (this.availabilityByAsset()[assetId] || []).length;
  }

  availableSlotCount(assetId: string): number {
    return (this.availabilityByAsset()[assetId] || []).filter((slot) => slot.status === 'AVAILABLE').length;
  }

  statusLabel(status: AssetStatus): string {
    const labels: Record<AssetStatus, string> = {
      DRAFT: 'Draft',
      PENDING_APPROVAL: 'Menunggu tinjauan',
      ACTIVE: 'Aktif',
      REJECTED: 'Perlu revisi',
      INACTIVE: 'Nonaktif',
      ARCHIVED: 'Diarsipkan'
    };
    return labels[status];
  }

  availabilityStatusLabel(status: Availability['status']): string {
    return {
      AVAILABLE: 'Tersedia',
      RESERVED: 'Dipesan',
      BLOCKED: 'Diblokir',
      CANCELLED: 'Dibatalkan'
    }[status];
  }

  durationHours(availability: Availability): number {
    return Math.max(
      1,
      Math.round((new Date(availability.endAt).getTime() - new Date(availability.startAt).getTime()) / 3_600_000)
    );
  }

  private loadAvailabilityRequests(
    assets: Asset[]
  ): Observable<Record<string, PageResult<Availability>>> {
    if (assets.length === 0) return of({});

    const requests: Record<string, Observable<PageResult<Availability>>> = {};
    for (const asset of assets) {
      requests[asset.id] = this.api.listAvailabilities(asset.id).pipe(
        catchError(() =>
          of({
            items: [],
            meta: { page: 1, limit: 100, total: 0, totalPages: 0 }
          })
        )
      );
    }
    return forkJoin(requests);
  }

  private dynamicAttributesValid(category: Category): boolean {
    return (category.attributes || []).every((attribute) => {
      if (!attribute.isRequired) return true;
      const value = this.attributeValue(attribute.id);
      return value !== undefined && value !== null && value !== '';
    });
  }

  private normalizedAttributeValue(attribute: CategoryAttribute, value: unknown): unknown {
    if (attribute.attributeType?.valueType === 'JSON' && typeof value === 'string') return JSON.parse(value);
    return value;
  }

  private replaceAsset(updated: Asset): void {
    this.assets.update((assets) => assets.map((asset) => (asset.id === updated.id ? updated : asset)));
  }

  private clearFeedback(): void {
    this.error.set(null);
    this.notice.set(null);
  }

  private errorMessage(error: unknown, fallback: string): string {
    const response = error as { error?: { message?: string } };
    return response?.error?.message || fallback;
  }
}
