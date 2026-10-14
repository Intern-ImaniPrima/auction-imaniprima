import { DatePipe, DecimalPipe } from '@angular/common';
import { DateTimeField } from '../../shared/date-time-field/date-time-field';
import {
  nextOperatingSession,
  operatingHoursLabel,
  operatingSession,
} from '../../core/operating-hours';
import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import {
  LucideArrowRight,
  LucideBoxes,
  LucideCalendarDays,
  LucideChevronLeft,
  LucideChevronRight,
  LucideFileText,
  LucideMapPin,
  LucideRefreshCw,
  LucideTruck,
  LucideUsers,
  LucideWarehouse,
} from '@lucide/angular';
import { forkJoin } from 'rxjs';

import {
  Asset,
  AssetMedia,
  AssetType,
  Availability,
  ListingAttributeValue,
} from '../../core/models';
import {
  listingImageUrl,
  listingMediaThumbnailUrl,
  listingMediaUrl,
} from '../../core/listing-media';
import {
  calculateRentalBookingEstimate,
  rentalDurationUnitLabel,
  rentalDurationUnitMilliseconds,
  toDatetimeLocalValue,
} from '../../core/rental-booking';
import type { RentalBookingEstimateError } from '../../core/rental-booking';
import { RentalApiService } from '../../core/rental-api.service';
import { reportNavigationFailure } from '../../core/navigation-result';
import { SessionService } from '../../core/session.service';
import { WorkspaceStoreService } from '../../core/workspace-store.service';
import {
  AvailabilityCalendar,
  CalendarRange,
} from '../../shared/availability-calendar/availability-calendar';

type ListingInformationTab = 'summary' | 'specification' | 'terms' | 'reviews';

@Component({
  selector: 'app-rental-detail-page',
  imports: [
    DateTimeField,
    AvailabilityCalendar,
    DatePipe,
    DecimalPipe,
    ReactiveFormsModule,
    RouterLink,
    LucideArrowRight,
    LucideBoxes,
    LucideCalendarDays,
    LucideChevronLeft,
    LucideChevronRight,
    LucideFileText,
    LucideMapPin,
    LucideRefreshCw,
    LucideTruck,
    LucideUsers,
    LucideWarehouse,
  ],
  templateUrl: './rental-detail-page.html',
  styleUrl: './rental-detail-page.scss',
})
export class RentalDetailPage implements OnInit {
  selectCalendarRange(range: CalendarRange): void {
    this.selectedSlotId.set(range.slotId);
    this.form.patchValue({ startAt: range.startAt, endAt: range.endAt });
  }
  private readonly fb = inject(FormBuilder);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly rentalApi = inject(RentalApiService);
  private readonly session = inject(SessionService);
  private readonly store = inject(WorkspaceStoreService);

  readonly asset = signal<Asset | null>(null);
  readonly slots = signal<Availability[]>([]);
  readonly calendarSlots = signal<Availability[]>([]);
  readonly operatingHoursLabel = operatingHoursLabel;
  readonly selectedSlotId = signal<string | null>(null);
  readonly selectedMediaIndex = signal(0);
  readonly brokenImageIds = signal<Set<string>>(new Set());
  readonly loading = signal(true);
  readonly loadFailed = signal(false);
  readonly booking = signal(false);
  readonly createdRentalId = signal<string | null>(null);
  readonly error = signal<string | null>(null);
  readonly activeInformationTab = signal<ListingInformationTab>('summary');

  readonly form = this.fb.nonNullable.group({
    startAt: ['', Validators.required],
    endAt: ['', Validators.required],
    notes: ['', [Validators.minLength(2), Validators.maxLength(1000)]],
  });

  private readonly bookingStartValue = toSignal(this.form.controls.startAt.valueChanges, {
    initialValue: this.form.controls.startAt.value,
  });
  private readonly bookingEndValue = toSignal(this.form.controls.endAt.valueChanges, {
    initialValue: this.form.controls.endAt.value,
  });

  readonly selectedSlot = computed(
    () => this.slots().find((slot) => slot.id === this.selectedSlotId()) || null,
  );
  readonly startingPriceSlot = computed(
    () =>
      [...this.slots()]
        .filter((slot) => Number(slot.priceAmount) > 0)
        .sort((left, right) => Number(left.priceAmount) - Number(right.priceAmount))[0] || null,
  );
  readonly bookingEstimateResult = computed(() => {
    const slot = this.selectedSlot();
    const asset = this.asset();

    if (!slot || !asset) {
      return { estimate: null, error: 'INVALID_RANGE' as RentalBookingEstimateError };
    }

    return calculateRentalBookingEstimate(
      slot,
      this.bookingStartValue(),
      this.bookingEndValue(),
      asset.category?.durationUnit,
      !asset.category,
    );
  });
  readonly bookingEstimate = computed(() => this.bookingEstimateResult().estimate);
  readonly bookingRangeError = computed(() => {
    const error = this.bookingEstimateResult().error;
    if (!this.selectedSlot() || !error) return null;

    const messages: Record<RentalBookingEstimateError, string> = {
      INVALID_RANGE: 'Waktu selesai harus setelah waktu mulai.',
      OUTSIDE_AVAILABILITY: 'Rentang booking harus berada di dalam jadwal seller.',
      OUTSIDE_OPERATING_HOURS: 'Pilih waktu di dalam satu sesi jam operasional Seller.',
      INVALID_PRICE: 'Tarif jadwal ini belum dapat digunakan.',
      UNSUPPORTED_DURATION_UNIT: 'Satuan tarif kategori belum mendukung booking sebagian.',
    };

    return messages[error];
  });
  readonly bookingMin = computed(() => {
    const slot = this.selectedSlot();
    return slot ? toDatetimeLocalValue(this.earliestBookableStart(slot)) : '';
  });
  readonly bookingMax = computed(() => {
    const slot = this.selectedSlot();
    return slot ? toDatetimeLocalValue(this.latestBookableEnd(slot)) : '';
  });
  readonly galleryMedia = computed(() =>
    [...(this.asset()?.media || [])].sort(
      (left, right) =>
        left.sortOrder - right.sortOrder || left.createdAt.localeCompare(right.createdAt),
    ),
  );
  readonly selectedMedia = computed(
    () => this.galleryMedia()[this.selectedMediaIndex()] ?? this.galleryMedia()[0] ?? null,
  );
  readonly displayImageUrl = computed(() => {
    const asset = this.asset();
    const media = this.selectedMedia();
    const imageKey = media?.id || (asset ? `asset:${asset.id}` : null);

    if (!asset || !imageKey || this.brokenImageIds().has(imageKey)) {
      return null;
    }

    return media ? listingMediaUrl(media) : listingImageUrl(asset);
  });

  ngOnInit(): void {
    const assetId = this.route.snapshot.paramMap.get('assetId');

    if (!assetId) {
      this.error.set('Listing tidak ditemukan.');
      this.loading.set(false);
      return;
    }

    this.load(assetId);
  }

  selectSlot(id: string): void {
    this.error.set(null);
    this.selectedSlotId.set(id);
    this.applySlotRange(this.slots().find((slot) => slot.id === id) || null);
  }

  selectInformationTab(tab: ListingInformationTab): void {
    this.activeInformationTab.set(tab);
  }

  retryLoad(): void {
    const assetId = this.route.snapshot.paramMap.get('assetId');
    if (assetId) this.load(assetId);
  }

  selectMedia(index: number): void {
    if (index < 0 || index >= this.galleryMedia().length) return;

    this.selectedMediaIndex.set(index);
  }

  previousMedia(): void {
    this.selectMedia(this.selectedMediaIndex() - 1);
  }

  nextMedia(): void {
    this.selectMedia(this.selectedMediaIndex() + 1);
  }

  thumbnailImage(media: AssetMedia): string | null {
    return this.brokenImageIds().has(media.id) ? null : listingMediaThumbnailUrl(media);
  }

  markSelectedImageBroken(): void {
    const asset = this.asset();
    const imageKey = this.selectedMedia()?.id || (asset ? `asset:${asset.id}` : null);

    if (imageKey) this.markImageBroken(imageKey);
  }

  markThumbnailBroken(media: AssetMedia): void {
    this.markImageBroken(media.id);
  }

  createBooking(): void {
    if (this.booking()) return;
    const existingRentalId = this.createdRentalId();
    if (existingRentalId) {
      this.booking.set(true);
      this.error.set(null);
      this.openCheckout(existingRentalId);
      return;
    }
    const selectedSlot = this.selectedSlot();
    const estimate = this.bookingEstimate();

    if (!selectedSlot || !estimate) {
      this.error.set('Pilih jadwal dan rentang waktu yang valid terlebih dahulu.');
      return;
    }

    if (this.booking()) {
      return;
    }

    if (this.form.invalid) {
      this.form.markAllAsTouched();
      this.error.set('Periksa kembali catatan untuk seller.');
      return;
    }

    const notes = this.form.controls.notes.value.trim();
    this.booking.set(true);
    this.error.set(null);

    if (this.session.mode() === 'demo') {
      const rental = this.store.createRental(this.session.user(), {
        availabilityId: selectedSlot.id,
        startAt: estimate.startAt,
        endAt: estimate.endAt,
        notes: notes || undefined,
      });

      if (!rental) {
        this.error.set('Jadwal tidak dapat dipesan.');
        this.booking.set(false);
        return;
      }

      this.openCheckout(rental.id);
      return;
    }

    this.rentalApi
      .create({
        availabilityId: selectedSlot.id,
        startAt: estimate.startAt,
        endAt: estimate.endAt,
        notes: notes || undefined,
      })
      .subscribe({
        next: (rental) => this.openCheckout(rental.id),
        error: (error) => {
          this.error.set(
            error?.error?.message ||
              'Pemesanan belum berhasil. Periksa kembali jadwal yang dipilih.',
          );
          this.booking.set(false);
        },
      });
  }

  private openCheckout(rentalId: string): void {
    this.createdRentalId.set(rentalId);
    reportNavigationFailure(this.router.navigate(['/checkout/rentals', rentalId]), () => {
      this.booking.set(false);
      this.error.set(
        'Pesanan sudah dibuat. Coba buka checkout kembali atau lanjutkan melalui Pesanan.',
      );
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

  durationHours(slot: Availability): number {
    return Math.max(
      1,
      Math.round((new Date(slot.endAt).getTime() - new Date(slot.startAt).getTime()) / 3_600_000),
    );
  }

  durationUnitLabel(value?: string | null): string {
    return rentalDurationUnitLabel(value);
  }

  selectedDurationHours(): number {
    const estimate = this.bookingEstimate();
    if (!estimate) return 0;

    return Math.max(
      0,
      (new Date(estimate.endAt).getTime() - new Date(estimate.startAt).getTime()) / 3_600_000,
    );
  }

  selectedDurationLabel(): string {
    const estimate = this.bookingEstimate();
    if (!estimate) return '-';
    const hours = this.selectedDurationHours();
    const unitHours = (rentalDurationUnitMilliseconds(estimate.durationUnit) || 0) / 3_600_000;
    const units = unitHours ? hours / unitHours : 0;
    const formatter = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 1 });
    return units > 0 && Number.isInteger(units)
      ? `${formatter.format(units)} ${this.durationUnitLabel(estimate.durationUnit)}`
      : `${formatter.format(hours)} jam`;
  }

  attributeLabel(attribute: ListingAttributeValue): string {
    return attribute.categoryAttribute?.label || 'Spesifikasi';
  }

  attributeValue(attribute: ListingAttributeValue): string {
    const value = attribute.value;
    const optionLabels: Record<string, string> = {
      STANDARD: 'Standar',
      SECURE: 'Aman',
      PRIORITY: 'Prioritas',
      NEW: 'Baru',
      GOOD: 'Baik',
      FAIR: 'Cukup',
    };

    if (typeof value === 'boolean') return value ? 'Ya' : 'Tidak';
    if (Array.isArray(value))
      return value.map((item) => this.humanizeAttributeText(item)).join(', ');
    if (value && typeof value === 'object') {
      return Object.values(value)
        .map((item) => this.humanizeAttributeText(item))
        .join(' x ');
    }
    if (typeof value === 'string' && optionLabels[value]) return optionLabels[value];
    if (typeof value === 'string') return this.humanizeAttributeText(value);
    return String(value ?? '-');
  }

  private humanizeAttributeText(value: unknown): string {
    const text = String(value ?? '-')
      .replaceAll('_', ' ')
      .trim();

    if (text && text === text.toUpperCase()) {
      return text.toLowerCase().replace(/\b\w/g, (character) => character.toUpperCase());
    }

    return text || '-';
  }

  private load(assetId: string): void {
    this.loading.set(true);
    this.loadFailed.set(false);
    this.error.set(null);

    if (this.session.mode() === 'demo') {
      const asset = this.store.assets().find((item) => item.id === assetId) || null;
      const slots = this.store
        .availabilities()
        .filter((slot) => slot.assetId === assetId && slot.status !== 'CANCELLED');
      this.setLoadedData(asset, slots);
      return;
    }

    forkJoin({
      asset: this.rentalApi.getAsset(assetId),
      availabilities: this.rentalApi.listAssetAvailabilities(assetId),
    }).subscribe({
      next: ({ asset, availabilities }) => this.setLoadedData(asset, availabilities.items),
      error: (error) => {
        this.asset.set(null);
        this.slots.set([]);
        this.loadFailed.set(true);
        this.error.set(error?.error?.message || 'Detail listing belum dapat dimuat.');
        this.loading.set(false);
      },
    });
  }

  private setLoadedData(asset: Asset | null, slots: Availability[]): void {
    this.calendarSlots.set(slots);
    const activeSlots = slots
      .filter((slot) => slot.status === 'AVAILABLE')
      .filter((slot) => new Date(slot.endAt).getTime() > Date.now())
      .filter(
        (slot) =>
          this.earliestBookableStart(slot).getTime() < this.latestBookableEnd(slot).getTime(),
      )
      .sort((left, right) => new Date(left.startAt).getTime() - new Date(right.startAt).getTime());

    this.asset.set(asset);
    this.selectedMediaIndex.set(0);
    this.brokenImageIds.set(new Set());
    this.slots.set(activeSlots);
    this.selectedSlotId.set(activeSlots[0]?.id || null);
    this.applySlotRange(activeSlots[0] || null);
    this.loading.set(false);
  }

  private applySlotRange(slot: Availability | null): void {
    const start = slot ? this.earliestBookableStart(slot) : null;
    const unit = rentalDurationUnitMilliseconds(this.asset()?.category?.durationUnit);
    const end =
      slot && start
        ? new Date(
            Math.min(
              (slot.operatingHours
                ? operatingSession(slot, start)?.end || start
                : this.latestBookableEnd(slot)
              ).getTime(),
              unit ? start.getTime() + unit : Infinity,
            ),
          )
        : null;
    this.form.patchValue({
      startAt: start ? toDatetimeLocalValue(start) : '',
      endAt: end ? toDatetimeLocalValue(end) : '',
    });
  }

  private earliestBookableStart(slot: Availability): Date {
    const slotStart = new Date(slot.startAt).getTime();
    const minimumStart = Date.now() + 60 * 1000;
    const session = nextOperatingSession(slot, new Date(Math.max(slotStart, minimumStart)));
    return this.roundUpToBookingStep(session?.start || new Date(slot.endAt));
  }

  private latestBookableEnd(slot: Availability): Date {
    return this.roundDownToBookingStep(new Date(slot.endAt));
  }

  private roundUpToBookingStep(value: Date): Date {
    const stepMilliseconds = 30 * 60 * 1000;
    return new Date(Math.ceil(value.getTime() / stepMilliseconds) * stepMilliseconds);
  }

  private roundDownToBookingStep(value: Date): Date {
    const stepMilliseconds = 30 * 60 * 1000;
    return new Date(Math.floor(value.getTime() / stepMilliseconds) * stepMilliseconds);
  }

  private markImageBroken(imageKey: string): void {
    this.brokenImageIds.update((ids) => {
      const updated = new Set(ids);
      updated.add(imageKey);
      return updated;
    });
  }
}
