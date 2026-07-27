import { DatePipe, DecimalPipe } from '@angular/common';
import { Component, OnInit, computed, effect, inject, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import {
  LucideArchive,
  LucideArrowLeft,
  LucideBoxes,
  LucideCalendarDays,
  LucideCheckCircle2,
  LucideChevronLeft,
  LucideChevronRight,
  LucideClock3,
  LucideFileText,
  LucideMapPin,
  LucidePencilLine,
  LucidePlus,
  LucideRefreshCw,
  LucideSave,
  LucideSend,
  LucideShieldCheck,
  LucideX,
  LucideXCircle,
} from '@lucide/angular';
import { finalize, forkJoin } from 'rxjs';

import { listingImageUrl } from '../../core/listing-media';
import {
  Asset,
  AssetStatus,
  Availability,
  Category,
  CategoryAttribute,
  ListingAttributeValue,
  Notification,
} from '../../core/models';
import { NotificationRealtimeService } from '../../core/notification-realtime.service';
import {
  CreateListingPayload,
  SellerApiService,
  UpdateAvailabilityPayload,
} from '../../core/seller-api.service';
import { SessionService } from '../../core/session.service';

type DetailTab = 'OVERVIEW' | 'AVAILABILITY';

interface CalendarDay {
  date: Date;
  key: string;
  inCurrentMonth: boolean;
  today: boolean;
}

interface ReadinessItem {
  label: string;
  complete: boolean;
}

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

function toLocalDateTime(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(
    date.getHours(),
  )}:${pad(date.getMinutes())}`;
}

function defaultScheduleRange(date = new Date()): { startAt: string; endAt: string } {
  const start = new Date(date);
  start.setDate(start.getDate() + (date <= new Date() ? 1 : 0));
  start.setHours(9, 0, 0, 0);

  const end = new Date(start);
  end.setHours(17, 0, 0, 0);

  return {
    startAt: toLocalDateTime(start),
    endAt: toLocalDateTime(end),
  };
}

@Component({
  selector: 'app-seller-listing-detail-page',
  imports: [
    DatePipe,
    DecimalPipe,
    ReactiveFormsModule,
    RouterLink,
    LucideArchive,
    LucideArrowLeft,
    LucideBoxes,
    LucideCalendarDays,
    LucideCheckCircle2,
    LucideChevronLeft,
    LucideChevronRight,
    LucideClock3,
    LucideFileText,
    LucideMapPin,
    LucidePencilLine,
    LucidePlus,
    LucideRefreshCw,
    LucideSave,
    LucideSend,
    LucideShieldCheck,
    LucideX,
    LucideXCircle,
  ],
  templateUrl: './seller-listing-detail-page.html',
  styleUrl: './seller-listing-detail-page.scss',
})
export class SellerListingDetailPage implements OnInit {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly fb = inject(FormBuilder);
  private readonly api = inject(SellerApiService);
  private readonly realtime = inject(NotificationRealtimeService);
  private readonly session = inject(SessionService);

  readonly listingId = this.route.snapshot.paramMap.get('id') || '';
  readonly activeTab = signal<DetailTab>(
    this.route.snapshot.queryParamMap.get('tab') === 'availability'
      ? 'AVAILABILITY'
      : 'OVERVIEW',
  );
  readonly asset = signal<Asset | null>(null);
  readonly categories = signal<Category[]>([]);
  readonly availabilities = signal<Availability[]>([]);
  readonly loading = signal(true);
  readonly action = signal<string | null>(null);
  readonly error = signal<string | null>(null);
  readonly notice = signal<string | null>(null);
  readonly editingListing = signal(false);
  readonly listingFormSubmitted = signal(false);
  readonly selectedCategoryId = signal('');
  readonly attributeValues = signal<Record<string, unknown>>({});
  readonly showScheduleDialog = signal(false);
  readonly editingAvailabilityId = signal<string | null>(null);
  readonly archiveConfirmation = signal(false);
  readonly cancelAvailabilityId = signal<string | null>(null);
  readonly calendarCursor = signal(new Date(new Date().getFullYear(), new Date().getMonth(), 1));

  private wasConnected = false;

  readonly listingForm = this.fb.nonNullable.group({
    name: ['', [Validators.required, Validators.minLength(2), Validators.maxLength(160)]],
    description: ['', [Validators.maxLength(1000)]],
    categoryId: ['', [Validators.required]],
    baseLocation: ['', [Validators.required, Validators.minLength(2), Validators.maxLength(180)]],
    serviceArea: ['', [Validators.maxLength(300)]],
  });

  readonly scheduleForm = this.fb.nonNullable.group({
    startAt: ['', [Validators.required]],
    endAt: ['', [Validators.required]],
    priceAmount: [0, [Validators.required, Validators.min(0)]],
    currency: ['IDR', [Validators.required, Validators.minLength(3), Validators.maxLength(3)]],
    status: ['AVAILABLE' as 'AVAILABLE' | 'BLOCKED', [Validators.required]],
    notes: ['', [Validators.maxLength(1000)]],
  });

  readonly selectedCategory = computed(
    () =>
      this.categories().find((category) => category.id === this.selectedCategoryId()) || null,
  );
  readonly imageUrl = computed(() => listingImageUrl(this.asset()));
  readonly sortedAvailabilities = computed(() =>
    [...this.availabilities()].sort(
      (left, right) =>
        new Date(left.startAt).getTime() - new Date(right.startAt).getTime(),
    ),
  );
  readonly upcomingAvailabilities = computed(() =>
    this.sortedAvailabilities()
      .filter(
        (slot) =>
          slot.status !== 'CANCELLED' && new Date(slot.endAt).getTime() > Date.now(),
      )
      .slice(0, 12),
  );
  readonly canEditListing = computed(() => {
    const status = this.asset()?.status;
    return Boolean(status && !['PENDING_APPROVAL', 'ARCHIVED'].includes(status));
  });
  readonly canSubmitListing = computed(() => {
    const status = this.asset()?.status;
    return Boolean(status && ['DRAFT', 'REJECTED', 'INACTIVE'].includes(status));
  });
  readonly calendarTitle = computed(() =>
    new Intl.DateTimeFormat('id-ID', { month: 'long', year: 'numeric' }).format(
      this.calendarCursor(),
    ),
  );
  readonly calendarDays = computed<CalendarDay[]>(() => {
    const cursor = this.calendarCursor();
    const firstDay = new Date(cursor.getFullYear(), cursor.getMonth(), 1);
    const mondayOffset = (firstDay.getDay() + 6) % 7;
    const gridStart = new Date(firstDay);
    gridStart.setDate(firstDay.getDate() - mondayOffset);
    const todayKey = this.dateKey(new Date());

    return Array.from({ length: 42 }, (_, index) => {
      const date = new Date(gridStart);
      date.setDate(gridStart.getDate() + index);
      const key = this.dateKey(date);
      return {
        date,
        key,
        inCurrentMonth: date.getMonth() === cursor.getMonth(),
        today: key === todayKey,
      };
    });
  });
  readonly monthSlots = computed(() => {
    const cursor = this.calendarCursor();
    const monthStart = new Date(cursor.getFullYear(), cursor.getMonth(), 1).getTime();
    const monthEnd = new Date(cursor.getFullYear(), cursor.getMonth() + 1, 1).getTime();

    return this.sortedAvailabilities().filter(
      (slot) =>
        slot.status !== 'CANCELLED' &&
        new Date(slot.startAt).getTime() < monthEnd &&
        new Date(slot.endAt).getTime() > monthStart,
    );
  });
  readonly monthSummary = computed(() => {
    const slots = this.monthSlots();
    return {
      available: slots.filter((slot) => slot.status === 'AVAILABLE').length,
      reserved: slots.filter((slot) => slot.status === 'RESERVED').length,
      blocked: slots.filter((slot) => slot.status === 'BLOCKED').length,
    };
  });
  readonly readiness = computed<ReadinessItem[]>(() => {
    const asset = this.asset();
    if (!asset) return [];

    const category =
      this.categories().find((item) => item.id === asset.categoryId) || asset.category;
    const requiredIds = (category?.attributes || [])
      .filter((attribute) => attribute.isRequired)
      .map((attribute) => attribute.id);
    const filledIds = new Set(
      (asset.attributeValues || [])
        .filter((value) => value.value !== null && value.value !== '')
        .map((value) => value.categoryAttributeId),
    );

    return [
      { label: 'Informasi utama terisi', complete: Boolean(asset.name && asset.baseLocation) },
      {
        label: 'Deskripsi layanan tersedia',
        complete: Boolean(asset.description?.trim()),
      },
      {
        label: 'Spesifikasi wajib lengkap',
        complete: requiredIds.every((id) => filledIds.has(id)),
      },
      {
        label: 'Memiliki jadwal tersedia',
        complete: this.availabilities().some(
          (slot) =>
            slot.status === 'AVAILABLE' && new Date(slot.endAt).getTime() > Date.now(),
        ),
      },
    ];
  });
  readonly readinessCount = computed(
    () => this.readiness().filter((item) => item.complete).length,
  );

  constructor() {
    effect(() => {
      const notification = this.realtime.latestNotification();
      if (
        notification &&
        this.session.mode() === 'api' &&
        this.notificationAffectsListing(notification)
      ) {
        this.refreshAsset();
      }
    });

    effect(() => {
      const connected = this.realtime.connected();
      const shouldRefresh =
        connected && !this.wasConnected && Boolean(this.asset()) && !this.editingListing();
      this.wasConnected = connected;

      if (shouldRefresh && this.session.mode() === 'api') {
        this.refreshAsset();
      }
    });
  }

  ngOnInit(): void {
    this.load();
  }

  load(): void {
    if (!this.listingId) {
      this.error.set('Referensi listing tidak valid.');
      this.loading.set(false);
      return;
    }

    this.loading.set(true);
    this.clearFeedback();

    forkJoin({
      asset: this.api.getListing(this.listingId),
      categories: this.api.listCategories(),
      availabilities: this.api.listAvailabilities(this.listingId),
    })
      .pipe(finalize(() => this.loading.set(false)))
      .subscribe({
        next: ({ asset, categories, availabilities }) => {
          this.asset.set(asset);
          this.categories.set(categories.items);
          this.availabilities.set(availabilities.items);
          this.hydrateListingForm(asset);
        },
        error: (error) =>
          this.error.set(this.errorMessage(error, 'Detail listing belum dapat dimuat.')),
      });
  }

  setTab(tab: DetailTab): void {
    this.activeTab.set(tab);
    this.clearFeedback();
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: tab === 'AVAILABILITY' ? { tab: 'availability' } : { tab: null },
      queryParamsHandling: 'merge',
      replaceUrl: true,
    });
  }

  startEditing(): void {
    const asset = this.asset();
    if (!asset || !this.canEditListing()) return;

    this.hydrateListingForm(asset);
    this.listingFormSubmitted.set(false);
    this.clearFeedback();
    this.editingListing.set(true);
  }

  cancelEditing(): void {
    const asset = this.asset();
    if (this.action() === 'SAVE_LISTING') return;
    if (asset) this.hydrateListingForm(asset);
    this.editingListing.set(false);
  }

  chooseCategory(event: Event): void {
    const categoryId = (event.target as HTMLSelectElement).value;
    if (categoryId !== this.selectedCategoryId()) {
      this.attributeValues.set({});
    }
    this.selectedCategoryId.set(categoryId);
    this.listingForm.controls.categoryId.setValue(categoryId);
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

  saveListing(): void {
    const asset = this.asset();
    const category = this.selectedCategory();
    this.listingFormSubmitted.set(true);
    this.listingForm.markAllAsTouched();

    if (
      !asset ||
      !category ||
      this.listingForm.invalid ||
      !this.dynamicAttributesValid(category)
    ) {
      return;
    }

    let attributeValues: CreateListingPayload['attributeValues'];
    try {
      attributeValues = (category.attributes || [])
        .filter((attribute) => this.attributeValue(attribute.id) !== undefined)
        .map((attribute) => ({
          categoryAttributeId: attribute.id,
          value: this.normalizedAttributeValue(
            attribute,
            this.attributeValue(attribute.id),
          ),
        }));
    } catch {
      this.error.set('Nilai atribut JSON belum menggunakan format yang valid.');
      return;
    }

    const value = this.listingForm.getRawValue();
    this.action.set('SAVE_LISTING');
    this.clearFeedback();

    this.api
      .updateListing(asset.id, {
        name: value.name.trim(),
        description: value.description.trim() || undefined,
        categoryId: category.id,
        assetType: asset.assetType,
        baseLocation: value.baseLocation.trim(),
        serviceArea: value.serviceArea.trim() || undefined,
        attributeValues,
      })
      .pipe(finalize(() => this.action.set(null)))
      .subscribe({
        next: (updated) => {
          this.asset.set(updated);
          this.hydrateListingForm(updated);
          this.editingListing.set(false);
          this.notice.set(
            updated.status === 'PENDING_APPROVAL'
              ? 'Perubahan tersimpan dan listing masuk antrean peninjauan.'
              : 'Perubahan listing berhasil disimpan.',
          );
        },
        error: (error) =>
          this.error.set(this.errorMessage(error, 'Perubahan listing belum dapat disimpan.')),
      });
  }

  submitListing(): void {
    const asset = this.asset();
    if (!asset || !this.canSubmitListing()) return;

    this.action.set('SUBMIT_LISTING');
    this.clearFeedback();
    this.api
      .submitListing(asset.id)
      .pipe(finalize(() => this.action.set(null)))
      .subscribe({
        next: (updated) => {
          this.asset.set(updated);
          this.notice.set(
            updated.status === 'ACTIVE'
              ? 'Listing sudah aktif dan tampil di marketplace.'
              : 'Listing berhasil dikirim untuk ditinjau Admin.',
          );
        },
        error: (error) =>
          this.error.set(this.errorMessage(error, 'Listing belum dapat dikirim.')),
      });
  }

  deactivateListing(): void {
    const asset = this.asset();
    if (!asset || asset.status !== 'ACTIVE') return;

    this.action.set('DEACTIVATE_LISTING');
    this.clearFeedback();
    this.api
      .deactivateListing(asset.id)
      .pipe(finalize(() => this.action.set(null)))
      .subscribe({
        next: (updated) => {
          this.asset.set(updated);
          this.notice.set('Listing dinonaktifkan dan tidak lagi tampil di katalog Buyer.');
        },
        error: (error) =>
          this.error.set(this.errorMessage(error, 'Listing belum dapat dinonaktifkan.')),
      });
  }

  archiveListing(): void {
    const asset = this.asset();
    if (!asset || asset.status === 'ARCHIVED') return;

    this.action.set('ARCHIVE_LISTING');
    this.clearFeedback();
    this.api
      .archiveListing(asset.id)
      .pipe(finalize(() => this.action.set(null)))
      .subscribe({
        next: (updated) => {
          this.asset.set(updated);
          this.archiveConfirmation.set(false);
          this.editingListing.set(false);
          this.notice.set('Listing telah diarsipkan.');
        },
        error: (error) =>
          this.error.set(this.errorMessage(error, 'Listing belum dapat diarsipkan.')),
      });
  }

  openCreateSchedule(day?: CalendarDay): void {
    const asset = this.asset();
    if (!asset || asset.status === 'ARCHIVED') return;

    const baseDate = day ? new Date(day.date) : new Date();
    const range = defaultScheduleRange(baseDate);
    this.scheduleForm.reset({
      ...range,
      priceAmount: 0,
      currency: 'IDR',
      status: 'AVAILABLE',
      notes: '',
    });
    this.editingAvailabilityId.set(null);
    this.clearFeedback();
    this.showScheduleDialog.set(true);
  }

  openEditSchedule(availability: Availability): void {
    if (!this.canManageAvailability(availability)) return;

    this.scheduleForm.reset({
      startAt: toLocalDateTime(new Date(availability.startAt)),
      endAt: toLocalDateTime(new Date(availability.endAt)),
      priceAmount: availability.priceAmount || 0,
      currency: availability.currency,
      status: availability.status as 'AVAILABLE' | 'BLOCKED',
      notes: availability.notes || '',
    });
    this.editingAvailabilityId.set(availability.id);
    this.clearFeedback();
    this.showScheduleDialog.set(true);
  }

  closeScheduleDialog(): void {
    if (this.action() === 'SAVE_AVAILABILITY') return;
    this.showScheduleDialog.set(false);
    this.editingAvailabilityId.set(null);
  }

  saveAvailability(): void {
    const asset = this.asset();
    this.scheduleForm.markAllAsTouched();
    if (!asset || this.scheduleForm.invalid) return;

    const value = this.scheduleForm.getRawValue();
    if (new Date(value.endAt) <= new Date(value.startAt)) {
      this.error.set('Waktu selesai harus setelah waktu mulai.');
      return;
    }

    const payload: UpdateAvailabilityPayload = {
      startAt: new Date(value.startAt).toISOString(),
      endAt: new Date(value.endAt).toISOString(),
      priceAmount: value.priceAmount,
      currency: value.currency.toUpperCase(),
      status: value.status,
      notes: value.notes.trim() || null,
    };
    const availabilityId = this.editingAvailabilityId();
    const request = availabilityId
      ? this.api.updateAvailability(asset.id, availabilityId, payload)
      : this.api.createAvailability(asset.id, {
          startAt: new Date(value.startAt).toISOString(),
          endAt: new Date(value.endAt).toISOString(),
          priceAmount: value.priceAmount,
          currency: value.currency.toUpperCase(),
          status: value.status,
          notes: value.notes.trim() || undefined,
        });

    this.action.set('SAVE_AVAILABILITY');
    this.clearFeedback();
    request.pipe(finalize(() => this.action.set(null))).subscribe({
      next: (updated) => {
        this.availabilities.update((items) => {
          const exists = items.some((item) => item.id === updated.id);
          return exists
            ? items.map((item) => (item.id === updated.id ? updated : item))
            : [...items, updated];
        });
        this.showScheduleDialog.set(false);
        this.editingAvailabilityId.set(null);
        this.notice.set(
          availabilityId
            ? 'Perubahan jadwal berhasil disimpan.'
            : 'Jadwal baru berhasil ditambahkan.',
        );
      },
      error: (error) =>
        this.error.set(this.errorMessage(error, 'Jadwal belum dapat disimpan.')),
    });
  }

  cancelAvailability(availability: Availability): void {
    const asset = this.asset();
    if (!asset || !this.canManageAvailability(availability)) return;

    this.action.set(`CANCEL_AVAILABILITY:${availability.id}`);
    this.clearFeedback();
    this.api
      .cancelAvailability(asset.id, availability.id)
      .pipe(finalize(() => this.action.set(null)))
      .subscribe({
        next: (updated) => {
          this.availabilities.update((items) =>
            items.map((item) => (item.id === updated.id ? updated : item)),
          );
          this.cancelAvailabilityId.set(null);
          this.notice.set('Jadwal telah dibatalkan.');
        },
        error: (error) =>
          this.error.set(this.errorMessage(error, 'Jadwal belum dapat dibatalkan.')),
      });
  }

  previousMonth(): void {
    const cursor = this.calendarCursor();
    this.calendarCursor.set(new Date(cursor.getFullYear(), cursor.getMonth() - 1, 1));
  }

  nextMonth(): void {
    const cursor = this.calendarCursor();
    this.calendarCursor.set(new Date(cursor.getFullYear(), cursor.getMonth() + 1, 1));
  }

  currentMonth(): void {
    const now = new Date();
    this.calendarCursor.set(new Date(now.getFullYear(), now.getMonth(), 1));
  }

  slotsForDay(day: CalendarDay): Availability[] {
    const dayStart = new Date(day.date);
    dayStart.setHours(0, 0, 0, 0);
    const dayEnd = new Date(dayStart);
    dayEnd.setDate(dayEnd.getDate() + 1);

    return this.sortedAvailabilities().filter(
      (slot) =>
        slot.status !== 'CANCELLED' &&
        new Date(slot.startAt) < dayEnd &&
        new Date(slot.endAt) > dayStart,
    );
  }

  canManageAvailability(availability: Availability): boolean {
    return ['AVAILABLE', 'BLOCKED'].includes(availability.status);
  }

  durationHours(availability: Availability): number {
    return Math.max(
      1,
      Math.round(
        (new Date(availability.endAt).getTime() -
          new Date(availability.startAt).getTime()) /
          3_600_000,
      ),
    );
  }

  statusLabel(status: AssetStatus): string {
    const labels: Record<AssetStatus, string> = {
      DRAFT: 'Draft',
      PENDING_APPROVAL: 'Menunggu tinjauan',
      ACTIVE: 'Aktif',
      REJECTED: 'Perlu revisi',
      INACTIVE: 'Nonaktif',
      ARCHIVED: 'Diarsipkan',
    };
    return labels[status];
  }

  statusDescription(status: AssetStatus): string {
    const descriptions: Record<AssetStatus, string> = {
      DRAFT: 'Lengkapi informasi dan jadwal sebelum dikirim.',
      PENDING_APPROVAL: 'Admin sedang meninjau perubahan listing ini.',
      ACTIVE: 'Listing tampil dan dapat ditemukan oleh Buyer.',
      REJECTED: 'Periksa catatan Admin, perbaiki, lalu kirim ulang.',
      INACTIVE: 'Listing disembunyikan sementara dari katalog.',
      ARCHIVED: 'Listing ditutup permanen dan hanya dapat dilihat.',
    };
    return descriptions[status];
  }

  availabilityStatusLabel(status: Availability['status']): string {
    return {
      AVAILABLE: 'Tersedia',
      RESERVED: 'Dipesan',
      BLOCKED: 'Diblokir',
      CANCELLED: 'Dibatalkan',
    }[status];
  }

  attributeDisplayValue(attribute: ListingAttributeValue): string {
    const value = attribute.value;
    const labels: Record<string, string> = {
      STANDARD: 'Standar',
      SECURE: 'Aman',
      PRIORITY: 'Prioritas',
      NEW: 'Baru',
      GOOD: 'Baik',
      FAIR: 'Cukup',
    };

    if (typeof value === 'boolean') return value ? 'Ya' : 'Tidak';
    if (Array.isArray(value)) return value.join(', ');
    if (value && typeof value === 'object') return Object.values(value).join(' x ');
    if (typeof value === 'string' && labels[value]) return labels[value];
    return String(value ?? '-');
  }

  private hydrateListingForm(asset: Asset): void {
    this.listingForm.reset({
      name: asset.name,
      description: asset.description || '',
      categoryId: asset.categoryId || '',
      baseLocation: asset.baseLocation,
      serviceArea: asset.serviceArea || '',
    });
    this.selectedCategoryId.set(asset.categoryId || '');
    this.attributeValues.set(
      Object.fromEntries(
        (asset.attributeValues || []).map((attribute) => [
          attribute.categoryAttributeId,
          attribute.categoryAttribute?.attributeType?.valueType === 'JSON' &&
          typeof attribute.value === 'object'
            ? JSON.stringify(attribute.value)
            : attribute.value,
        ]),
      ),
    );
  }

  private dynamicAttributesValid(category: Category): boolean {
    return (category.attributes || []).every((attribute) => {
      if (!attribute.isRequired) return true;
      const value = this.attributeValue(attribute.id);
      return value !== undefined && value !== null && value !== '';
    });
  }

  private normalizedAttributeValue(attribute: CategoryAttribute, value: unknown): unknown {
    if (attribute.attributeType?.valueType === 'JSON' && typeof value === 'string') {
      return JSON.parse(value);
    }
    return value;
  }

  private refreshAsset(): void {
    if (!this.listingId || this.editingListing()) return;

    this.api.getListing(this.listingId).subscribe({
      next: (asset) => {
        this.asset.set(asset);
        this.hydrateListingForm(asset);
      },
    });
  }

  private notificationAffectsListing(notification: Notification): boolean {
    return (
      notification.referenceType === 'ASSET' &&
      notification.referenceId === this.listingId &&
      notification.type.startsWith('LISTING_')
    );
  }

  private dateKey(date: Date): string {
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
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
