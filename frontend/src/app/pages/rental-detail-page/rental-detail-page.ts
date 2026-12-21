import { DatePipe, DecimalPipe } from '@angular/common';
import { DateTimeField } from '../../shared/date-time-field/date-time-field';
import { MemberActions } from '../../shared/member-actions/member-actions';
import {
  nextOperatingSession,
  operatingHoursLabel,
  operatingRangeAllowed,
  operatingSession,
} from '../../core/operating-hours';
import {
  Component,
  DestroyRef,
  ElementRef,
  OnInit,
  ViewChild,
  computed,
  inject,
  signal,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { AppIcon } from '../../shared/icon/icon';
import {
  EMPTY,
  Subscription,
  distinctUntilChanged,
  finalize,
  forkJoin,
  interval,
  map,
  of,
} from 'rxjs';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { pollWhileVisible } from '../../core/visible-polling';

import {
  Asset,
  AssetMedia,
  AssetType,
  Availability,
  ListingAttributeValue,
  BookingPolicy,
} from '../../core/models';
import {
  listingImageUrl,
  listingMediaThumbnailUrl,
  listingMediaUrl,
  listingPhotoCredit,
} from '../../core/listing-media';
import {
  calculateRentalBookingEstimate,
  rentalDurationUnitLabel,
  rentalDurationUnitMilliseconds,
} from '../../core/rental-booking';
import { parseWibDateTime, wibDateTime as toDatetimeLocalValue } from '../../core/wib-date-time';
import { addMoney } from '../../core/money';
import { serviceDurationLabel } from '../../core/service-pricing';
import { availableQuantity, poolSize } from '../../core/rental-capacity';
import type { RentalBookingEstimateError } from '../../core/rental-booking';
import { RentalApiService } from '../../core/rental-api.service';
import { reportNavigationFailure } from '../../core/navigation-result';
import { SessionService } from '../../core/session.service';
import { attributeOptionLabel } from '../../core/category-attributes';
import {
  AvailabilityCalendar,
  CalendarRange,
} from '../../shared/availability-calendar/availability-calendar';

import { MoneyPipe } from '../../shared/money.pipe';
import { AddressPicker } from '../../shared/address-picker/address-picker';
import { RegionAddress } from '../../core/region-address';
import { BookingRangePipe } from '../../shared/booking-range.pipe';
import { buyerNeedsVerification } from '../../core/booking-policy';

type ListingInformationTab = 'summary' | 'specification' | 'terms';

@Component({
  selector: 'app-rental-detail-page',
  imports: [
    AddressPicker,
    MoneyPipe,
    MemberActions,
    DateTimeField,
    AvailabilityCalendar,
    DatePipe,
    DecimalPipe,
    ReactiveFormsModule,
    RouterLink,
    AppIcon,
  ],
  templateUrl: './rental-detail-page.html',
  styleUrl: './rental-detail-page.scss',
})
export class RentalDetailPage implements OnInit {
  readonly bookingPolicy = signal<BookingPolicy | null>(null);
  readonly needsVerification = computed(() =>
    buyerNeedsVerification(this.bookingPolicy(), this.amountDue()),
  );
  readonly useBuyerLocation = signal(false);
  readonly usageAddress = signal<RegionAddress | null>(null);
  toggleBuyerLocation(event: Event): void {
    this.useBuyerLocation.set((event.target as HTMLInputElement).checked);
    if (!this.useBuyerLocation()) this.usageAddress.set(null);
  }
  @ViewChild(AvailabilityCalendar) private calendar?: AvailabilityCalendar;
  // On desktop the booking bar appears only while both the main button and calendar are off screen.
  readonly submitInView = signal(true);
  readonly calendarInView = signal(false);
  private submitObserver?: IntersectionObserver;
  private calendarObserver?: IntersectionObserver;
  @ViewChild('submitButton') set submitButton(ref: ElementRef<HTMLElement> | undefined) {
    this.submitObserver?.disconnect();
    if (!ref || typeof IntersectionObserver === 'undefined') return;
    this.submitObserver = new IntersectionObserver(([entry]) =>
      this.submitInView.set(entry.isIntersecting),
    );
    this.submitObserver.observe(ref.nativeElement);
  }
  @ViewChild('bookingCalendar') set bookingCalendar(ref: ElementRef<HTMLElement> | undefined) {
    this.calendarObserver?.disconnect();
    if (!ref || typeof IntersectionObserver === 'undefined') return;
    this.calendarObserver = new IntersectionObserver(([entry]) =>
      this.calendarInView.set(entry.isIntersecting),
    );
    this.calendarObserver.observe(ref.nativeElement);
  }
  private readonly stopObserving = inject(DestroyRef).onDestroy(() => {
    this.submitObserver?.disconnect();
    this.calendarObserver?.disconnect();
  });
  private readonly now = toSignal(interval(30_000).pipe(map(() => Date.now())), {
    initialValue: Date.now(),
  });

  scrollToBooking(): void {
    document.getElementById('booking-form')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  selectDate(mode: 'start' | 'end'): void {
    this.calendar?.focusDate(mode);
  }
  selectCalendarRange(range: CalendarRange): void {
    this.selectedSlotId.set(range.slotId);
    this.form.patchValue({ startAt: range.startAt, endAt: range.endAt });
  }
  private readonly fb = inject(FormBuilder);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly rentalApi = inject(RentalApiService);
  readonly session = inject(SessionService);
  private readonly destroyRef = inject(DestroyRef);
  readonly refreshingAvailability = signal(false);
  readonly availabilityStale = signal(false);

  readonly asset = signal<Asset | null>(null);
  readonly slots = signal<Availability[]>([]);
  readonly calendarSlots = signal<Availability[]>([]);
  readonly bookableSlots = computed(() =>
    this.slots().filter(
      (slot) =>
        slot.status === 'AVAILABLE' &&
        this.earliestBookableStart(slot) < this.latestBookableEnd(slot),
    ),
  );
  readonly lastPublishedWindow = computed(
    () =>
      [...this.calendarSlots()]
        .filter((slot) => slot.status === 'AVAILABLE')
        .sort((a, b) => Date.parse(b.endAt) - Date.parse(a.endAt))[0] || null,
  );
  readonly emptyAvailabilityMessage = computed(() => {
    const now = this.now();
    const windows = this.calendarSlots();
    if (windows.some((slot) => slot.status === 'AVAILABLE' && Date.parse(slot.endAt) > now))
      return 'Tidak ada rentang waktu yang masih dapat dipilih. Silakan periksa periode tersedia lainnya atau tunggu jadwal baru dari Seller.';
    if (windows.some((slot) => slot.status === 'RESERVED' && Date.parse(slot.endAt) > now))
      return 'Jadwal pada periode ini sudah dipesan. Silakan tunggu Seller membuka ketersediaan lainnya.';
    if (windows.some((slot) => slot.status === 'BLOCKED' && Date.parse(slot.endAt) > now))
      return 'Jadwal pada periode ini sedang tidak dibuka untuk pemesanan.';
    return windows.length
      ? 'Periode ketersediaan sebelumnya telah berakhir. Seller belum membuka jadwal baru.'
      : 'Tidak ada jadwal aktif yang dapat dipesan. Jadwal lama mungkin sudah berakhir atau Seller belum membuka periode baru.';
  });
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

  /** Keeps " - Kota" attached to the word before it, so a title never starts a line with "-". */
  headingName(name: string): string {
    return name.replace(/ - /g, ' - ');
  }

  /** The chosen period as one readable line, for the desktop booking bar. */
  readonly selectedPeriodLabel = computed(() => {
    const start = parseWibDateTime(this.bookingStartValue() || '');
    const end = parseWibDateTime(this.bookingEndValue() || '');
    if (!Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime())) return '';
    return new BookingRangePipe().transform(start.toISOString(), end.toISOString());
  });

  readonly selectedSlot = computed(
    () => this.bookableSlots().find((slot) => slot.id === this.selectedSlotId()) || null,
  );
  /** Units the Buyer books; multi-unit listings only. */
  readonly quantity = signal(1);
  readonly stock = computed(() => poolSize(this.asset()));
  /** Lowest number of free units across the whole selected interval. */
  readonly freeUnits = computed(() =>
    availableQuantity(
      this.selectedSlot(),
      parseWibDateTime(this.bookingStartValue()),
      parseWibDateTime(this.bookingEndValue()),
    ),
  );
  readonly quantityError = computed(() => {
    if (!Number.isInteger(this.quantity()) || this.quantity() < 1)
      return 'Isi jumlah unit dengan bilangan bulat mulai dari 1.';
    if (this.quantity() > this.stock())
      return `Stok produk ini ${this.stock()} unit. Kurangi jumlah atau pilih produk lain.`;
    if (!this.selectedSlot() || !this.bookingEstimate()) return null;
    if (this.freeUnits() === 0)
      return 'Unit tidak tersedia sepanjang jadwal ini. Pilih waktu lain.';
    return this.quantity() > this.freeUnits()
      ? `Hanya ${this.freeUnits()} unit tersedia sepanjang jadwal ini. Kurangi jumlah atau pilih jam lain.`
      : null;
  });

  setQuantity(value: number | string): void {
    this.quantity.set(value === '' ? Number.NaN : Number(value));
  }
  readonly startingPriceSlot = computed(
    () =>
      [...this.bookableSlots()]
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
      parseWibDateTime(this.bookingStartValue()),
      parseWibDateTime(this.bookingEndValue()),
      asset.category?.durationUnit,
      !asset.category,
      this.stock() > 1 ? this.quantity() : 1,
    );
  });
  readonly bookingEstimate = computed(() => this.bookingEstimateResult().estimate);
  // The listing's simulated deposit per unit for the chosen quantity; paid with the rent and
  // returned in full when the rental completes.
  readonly depositDue = computed(() => {
    const estimate = this.bookingEstimate();
    const deposit = this.asset()?.depositAmount || 0;
    return estimate && deposit > 0 ? deposit * (estimate.quantity || 1) : 0;
  });
  readonly amountDue = computed(() => {
    const estimate = this.bookingEstimate();
    return estimate ? addMoney(estimate.totalPriceAmount, this.depositDue()) : 0;
  });
  readonly bookingRangeError = computed(() => {
    const error = this.bookingEstimateResult().error;
    if (!this.selectedSlot() || !error) return null;

    const messages: Record<RentalBookingEstimateError, string> = {
      INVALID_RANGE: 'Waktu selesai harus setelah waktu mulai.',
      OUTSIDE_AVAILABILITY: 'Rentang pesanan harus berada di dalam jadwal seller.',
      OUTSIDE_OPERATING_HOURS: 'Pilih waktu di dalam satu sesi jam operasional Seller.',
      INVALID_PRICE: 'Tarif jadwal ini belum dapat digunakan.',
      PRICE_LIMIT_EXCEEDED:
        'Total sewa melebihi batas nominal transaksi. Pilih durasi lebih pendek.',
      UNSUPPORTED_DURATION_UNIT: 'Satuan tarif kategori belum mendukung pesanan sebagian.',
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
  readonly startTimeOptions = computed(() =>
    this.availableTimes(this.bookingStartValue(), 'start'),
  );
  readonly endTimeOptions = computed(() => this.availableTimes(this.bookingEndValue(), 'end'));
  readonly bookingTimeAllowed = computed(
    () =>
      this.startTimeOptions().includes(this.bookingStartValue().slice(11, 16)) &&
      this.endTimeOptions().includes(this.bookingEndValue().slice(11, 16)),
  );
  readonly galleryMedia = computed(() =>
    [...(this.asset()?.media || [])].sort(
      (left, right) =>
        left.sortOrder - right.sortOrder || left.createdAt.localeCompare(right.createdAt),
    ),
  );
  readonly selectedMedia = computed(
    () => this.galleryMedia()[this.selectedMediaIndex()] ?? this.galleryMedia()[0] ?? null,
  );
  readonly photoCredit = computed(() => listingPhotoCredit(this.asset()));
  readonly displayImageUrl = computed(() => {
    const asset = this.asset();
    const media = this.selectedMedia();
    const imageKey = media?.id || (asset ? `asset:${asset.id}` : null);

    if (!asset || !imageKey || this.brokenImageIds().has(imageKey)) {
      return null;
    }

    return media ? listingMediaUrl(media) : listingImageUrl(asset);
  });

  private currentAssetId: string | null = null;
  private loadSubscription: Subscription | null = null;

  ngOnInit(): void {
    this.destroyRef.onDestroy(() => this.loadSubscription?.unsubscribe());
    if (this.session.isActiveSession()) {
      this.rentalApi
        .getBookingPolicy()
        .pipe(takeUntilDestroyed(this.destroyRef))
        .subscribe({
          next: (policy) => this.bookingPolicy.set(policy),
          error: () => {
            /* The server still enforces verification if this advisory read fails. */
          },
        });
    }
    const paramMap$ = this.route.paramMap ?? of(this.route.snapshot.paramMap);
    paramMap$
      .pipe(
        map((params) => params.get('assetId')),
        distinctUntilChanged(),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe((assetId) => {
        this.currentAssetId = assetId;
        if (!assetId) {
          this.error.set('Produk tidak ditemukan.');
          this.loading.set(false);
          return;
        }
        this.load(assetId);
      });

    pollWhileVisible(() => {
      const activeId = this.currentAssetId;
      if (
        !activeId ||
        this.loading() ||
        this.refreshingAvailability() ||
        this.booking() ||
        this.createdRentalId()
      )
        return EMPTY;
      return this.availabilityRequest(activeId);
    }, 15)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((result) => {
        if (result.ok)
          this.applyRefreshedAvailability(result.data.asset, result.data.availabilities.items);
        else this.availabilityStale.set(true);
      });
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

  refreshAvailability(): void {
    const id = this.asset()?.id;
    if (
      !id ||
      this.loading() ||
      this.refreshingAvailability() ||
      this.booking() ||
      this.createdRentalId()
    )
      return;

    this.availabilityRequest(id)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (result) =>
          this.applyRefreshedAvailability(result.asset, result.availabilities.items),
        error: () => this.availabilityStale.set(true),
      });
  }

  private availabilityRequest(id: string) {
    this.refreshingAvailability.set(true);
    return forkJoin({
      asset: this.rentalApi.getAsset(id, !this.session.isActiveSession()),
      availabilities: this.rentalApi.listAssetAvailabilities(id, !this.session.isActiveSession()),
    }).pipe(finalize(() => this.refreshingAvailability.set(false)));
  }

  private applyRefreshedAvailability(asset: Asset, slots: Availability[]): void {
    this.asset.set(asset);
    this.calendarSlots.set(slots);
    const active = slots.filter(
      (slot) => slot.status === 'AVAILABLE' && Date.parse(slot.endAt) > Date.now(),
    );
    this.slots.set(active);
    const start = parseWibDateTime(this.form.controls.startAt.value);
    const end = parseWibDateTime(this.form.controls.endAt.value);
    const covering = active.find(
      (slot) => Date.parse(slot.startAt) <= +start && Date.parse(slot.endAt) >= +end,
    );
    if (this.selectedSlotId() && !active.some((slot) => slot.id === this.selectedSlotId())) {
      this.selectedSlotId.set(covering?.id || null);
      if (!covering)
        this.error.set('Jadwal pilihan Anda tidak lagi tersedia. Pilih jadwal lain pada kalender.');
    }
    this.availabilityStale.set(false);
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
    if (!this.session.isActiveSession()) {
      const target = this.router
        .createUrlTree(['/rentals', this.asset()?.id], {
          queryParams: {
            slot: this.selectedSlotId(),
            start: this.form.controls.startAt.value,
            end: this.form.controls.endAt.value,
            quantity: this.quantity(),
          },
        })
        .toString();
      reportNavigationFailure(
        this.router.navigate(['/auth'], { queryParams: { returnUrl: target } }),
        () => {
          this.error.set('Halaman masuk belum dapat dibuka. Coba lagi.');
        },
      );
      return;
    }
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

    if (this.quantityError()) {
      this.error.set(this.quantityError());
      return;
    }

    if (!this.bookingTimeAllowed() || this.form.controls.notes.invalid) {
      this.form.markAllAsTouched();
      this.error.set(
        this.form.controls.notes.invalid
          ? 'Periksa kembali catatan untuk seller.'
          : 'Pilih jam dan menit yang tersedia pada jadwal Seller.',
      );
      return;
    }

    const notes = this.form.controls.notes.value.trim();
    if (this.needsVerification()) {
      this.error.set('Verifikasi identitas diperlukan sebelum memesan dengan total ini.');
      return;
    }
    if (this.useBuyerLocation() && !this.usageAddress()) {
      this.error.set('Lengkapi lokasi penggunaan dari provinsi hingga alamat lengkap.');
      return;
    }
    this.booking.set(true);
    this.error.set(null);

    this.rentalApi
      .create({
        availabilityId: selectedSlot.id,
        startAt: estimate.startAt,
        endAt: estimate.endAt,
        ...(this.stock() > 1 ? { quantity: estimate.quantity } : {}),
        ...(this.useBuyerLocation() && this.usageAddress()
          ? { usageAddress: this.usageAddress()! }
          : {}),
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
          if (error?.status === 409) this.refreshAvailability();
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
    return serviceDurationLabel(estimate.startAt, estimate.endAt);
  }

  attributeLabel(attribute: ListingAttributeValue): string {
    return attribute.categoryAttribute?.label || 'Spesifikasi';
  }

  attributeValue(attribute: ListingAttributeValue): string {
    const value = attribute.value;

    if (typeof value === 'boolean') return value ? 'Ya' : 'Tidak';
    if (Array.isArray(value))
      return value.map((item) => this.humanizeAttributeText(item)).join(', ');
    if (value && typeof value === 'object') {
      return Object.values(value)
        .map((item) => this.humanizeAttributeText(item))
        .join(' x ');
    }
    if (typeof value === 'string')
      return attributeOptionLabel(value, attribute.categoryAttribute?.options);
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
    this.loadSubscription?.unsubscribe();
    this.loading.set(true);
    this.loadFailed.set(false);
    this.error.set(null);

    this.loadSubscription = forkJoin({
      asset: this.rentalApi.getAsset(assetId, !this.session.isActiveSession()),
      availabilities: this.rentalApi.listAssetAvailabilities(
        assetId,
        !this.session.isActiveSession(),
      ),
    }).subscribe({
      next: ({ asset, availabilities }) => this.setLoadedData(asset, availabilities.items),
      error: (error) => {
        this.asset.set(null);
        this.slots.set([]);
        this.loadFailed.set(true);
        this.error.set(error?.error?.message || 'Detail produk belum dapat dimuat.');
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
    const query = this.route.snapshot.queryParamMap;
    const restoredSlot = activeSlots.find((slot) => slot.id === query.get('slot'));
    const start = query.get('start'),
      end = query.get('end');
    if (
      restoredSlot &&
      start &&
      end &&
      /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(start) &&
      /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(end)
    ) {
      const estimate = calculateRentalBookingEstimate(
        restoredSlot,
        parseWibDateTime(start),
        parseWibDateTime(end),
        asset?.category?.durationUnit,
        !asset?.category,
      );
      if (estimate.estimate) {
        this.selectedSlotId.set(restoredSlot.id);
        this.form.patchValue({ startAt: start, endAt: end });
        this.setQuantity(query.get('quantity') || 1);
      }
    }
    this.loading.set(false);
  }

  private applySlotRange(slot: Availability | null): void {
    const start = slot ? this.suggestedStart(slot) : null;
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
    const minimumStart = this.now() + 60 * 1000;
    let after = Math.max(slotStart, minimumStart);
    // Minute rounding at closing time must not select an empty operating session.
    for (let attempt = 0; attempt < 8; attempt++) {
      const session = nextOperatingSession(slot, new Date(after));
      if (!session) break;
      const start = this.roundUpToBookingStep(session.start);
      if (start < this.roundDownToBookingStep(session.end)) return start;
      after = session.end.getTime();
    }
    return new Date(slot.endAt);
  }

  // Without operating hours the form still opens at a working hour instead of the current
  // minute: the next whole hour during the day, otherwise 08.00 WIB.
  private suggestedStart(slot: Availability): Date {
    const earliest = this.earliestBookableStart(slot);
    if (slot.operatingHours) return earliest;
    const local = toDatetimeLocalValue(earliest);
    const hour = Number(local.slice(11, 13));
    const nextHour = new Date(Math.ceil(earliest.getTime() / 3_600_000) * 3_600_000);
    let suggestion = parseWibDateTime(`${local.slice(0, 10)}T08:00`);
    if (hour >= 8 && hour < 19) suggestion = nextHour;
    else if (hour >= 19) suggestion = new Date(suggestion.getTime() + 86_400_000);
    return suggestion < this.latestBookableEnd(slot) ? suggestion : earliest;
  }

  private latestBookableEnd(slot: Availability): Date {
    return this.roundDownToBookingStep(new Date(slot.endAt));
  }

  private roundUpToBookingStep(value: Date): Date {
    const stepMilliseconds = 60 * 1000;
    return new Date(Math.ceil(value.getTime() / stepMilliseconds) * stepMilliseconds);
  }

  private roundDownToBookingStep(value: Date): Date {
    const stepMilliseconds = 60 * 1000;
    return new Date(Math.floor(value.getTime() / stepMilliseconds) * stepMilliseconds);
  }

  private markImageBroken(imageKey: string): void {
    this.brokenImageIds.update((ids) => {
      const updated = new Set(ids);
      updated.add(imageKey);
      return updated;
    });
  }

  private availableTimes(value: string, mode: 'start' | 'end'): string[] {
    const slot = this.selectedSlot();
    const day = parseWibDateTime(`${value.slice(0, 10)}T00:00`);
    if (!slot || !Number.isFinite(day.getTime())) return [];
    const start = parseWibDateTime(this.bookingStartValue());
    const session = operatingSession(slot, day);
    const minimum = this.earliestBookableStart(slot).getTime();
    const last = this.latestBookableEnd(slot).getTime();
    const result: string[] = [];
    for (let minute = 0; minute < 1440; minute++) {
      const candidate = new Date(day.getTime() + minute * 60_000);
      const allowed =
        mode === 'start'
          ? session &&
            candidate >= session.start &&
            candidate.getTime() >= minimum &&
            candidate.getTime() + 60_000 <=
              (slot.operatingHours ? Math.min(session.end.getTime(), last) : last)
          : start.getTime() >= minimum &&
            start >= new Date(slot.startAt) &&
            candidate > start &&
            candidate.getTime() <= last &&
            operatingRangeAllowed(slot, start, candidate);
      const capacity =
        mode === 'start'
          ? availableQuantity(slot, candidate, new Date(candidate.getTime() + 60_000))
          : availableQuantity(slot, start, candidate);
      if (allowed && capacity >= this.quantity())
        result.push(toDatetimeLocalValue(candidate).slice(11, 16));
    }
    return result;
  }
}
