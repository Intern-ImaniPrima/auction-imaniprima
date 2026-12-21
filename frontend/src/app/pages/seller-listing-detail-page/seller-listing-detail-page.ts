import { ButtonDirective } from '../../shared/button/button.directive';
import { DatePipe } from '@angular/common';
import {
  Component,
  DestroyRef,
  ElementRef,
  HostListener,
  Injector,
  OnInit,
  afterNextRender,
  computed,
  effect,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { Subscription, distinctUntilChanged, finalize, forkJoin, map, of } from 'rxjs';
import { DateTimeField } from '../../shared/date-time-field/date-time-field';
import { AppIcon } from '../../shared/icon/icon';
import { LocationPicker, samePoint } from '../../shared/location-picker/location-picker';
import { AppModal } from '../../shared/modal/modal';
import { OperatingHoursEditor } from '../../shared/operating-hours-editor/operating-hours-editor';
import { TrackingChoice } from '../../shared/tracking-choice/tracking-choice';

import {
  attributeOptionLabel,
  locationAttributeFallback,
  activeCategoryAttributes as selectActiveCategoryAttributes,
} from '../../core/category-attributes';
import { listingImageUrl, listingMediaThumbnailUrl } from '../../core/listing-media';
import { listingTermsValidator, parseListingTerms } from '../../core/listing-terms';
import {
  areRequiredAttributesValid,
  attributeOptions,
  buildListingAttributePayload,
  isRequiredAttributeMissing,
  parseAttributeInputValue,
} from '../../core/seller-listing-form';
import {
  Asset,
  AssetMedia,
  Availability,
  Category,
  CategoryAttribute,
  ListingLocationMode,
  MapPoint,
  Notification,
  OperatingHours,
} from '../../core/models';
import { NotificationRealtimeService } from '../../core/notification-realtime.service';
import { RegionAddress, regionAddressLabel, storedAddress } from '../../core/region-address';
import { rentalDurationUnitLabel } from '../../core/rental-booking';
import {
  CreateListingPayload,
  SellerApiService,
  UpdateAvailabilityPayload,
} from '../../core/seller-api.service';
import type { SellerAvailabilityPlanError } from '../../core/seller-availability-plan';
import { planSellerAvailability } from '../../core/seller-availability-plan';
import { serviceDurationLabel } from '../../core/service-pricing';
import { SessionService } from '../../core/session.service';
import { UploadPolicy } from '../../core/upload-policy';
import { parseWibDateTime, wibDateTime } from '../../core/wib-date-time';
import { AddressPicker } from '../../shared/address-picker/address-picker';

import { MoneyPipe } from '../../shared/money.pipe';
import { AppFeedback } from '../../shared/feedback/feedback';
import {
  CalendarDay,
  attributeDisplayValue,
  availabilityStatusLabel,
  durationHours,
  slotTimeOnDay,
  statusDescription,
  statusLabel,
} from './seller-listing-detail-format';

type DetailTab = 'OVERVIEW' | 'AVAILABILITY';

interface ReadinessItem {
  label: string;
  complete: boolean;
}

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

function toLocalDateTime(date: Date): string {
  return wibDateTime(date);
}

function roundUpToScheduleStep(date: Date): Date {
  const stepMilliseconds = 30 * 60 * 1000;
  return new Date(Math.ceil(date.getTime() / stepMilliseconds) * stepMilliseconds);
}

function defaultScheduleRange(date = new Date()): { startAt: string; endAt: string } {
  const today = wibDateTime(Date.now()).slice(0, 10);
  const selectedDay = wibDateTime(date).slice(0, 10);
  const start =
    selectedDay > today
      ? parseWibDateTime(selectedDay + 'T09:00')
      : roundUpToScheduleStep(new Date(Date.now() + 30 * 60 * 1000));

  const end = new Date(start.getTime() + 8 * 3600000);

  return {
    startAt: toLocalDateTime(start),
    endAt: toLocalDateTime(end),
  };
}

@Component({
  selector: 'app-seller-listing-detail-page',
  imports: [
    AppModal,
    TrackingChoice,
    LocationPicker,
    MoneyPipe,
    DateTimeField,
    OperatingHoursEditor,
    AddressPicker,
    DatePipe,

    ReactiveFormsModule,
    RouterLink,
    AppIcon,
    ButtonDirective,
    AppFeedback,
  ],
  templateUrl: './seller-listing-detail-page.html',
  styleUrls: [
    './seller-listing-detail-page.scss',
    './seller-listing-responsive.scss',
    './seller-listing-review.scss',
    './seller-listing-setup.scss',
  ],
})
export class SellerListingDetailPage implements OnInit {
  readonly uploadPolicy = inject(UploadPolicy);
  readonly serviceDurationLabel = serviceDurationLabel;
  readonly attributeOptionLabel = attributeOptionLabel;
  readonly address = signal<RegionAddress | null>(null);
  readonly initialAddress = signal<RegionAddress | null>(null);
  readonly mapAddressSuggestion = signal<Partial<RegionAddress> | null>(null);
  readonly locationMode = signal<ListingLocationMode>('FIXED');
  readonly trackingMode = signal<'NONE' | 'SIMULATED' | null>(null);
  readonly mapPoint = signal<MapPoint | null>(null);
  readonly locationPicker = viewChild(LocationPicker);
  readonly pinPending = signal(false);
  setAddress(address: RegionAddress | null): void {
    this.address.set(address);
    this.listingForm.controls.baseLocation.setValue(address ? regionAddressLabel(address) : '');
  }
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly fb = inject(FormBuilder);
  private readonly api = inject(SellerApiService);
  private readonly realtime = inject(NotificationRealtimeService);
  private readonly session = inject(SessionService);
  private readonly element = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);
  private readonly destroyRef = inject(DestroyRef);
  private loadSubscription: Subscription | null = null;

  listingId = this.route.snapshot.paramMap.get('id') || '';
  readonly setupMode = signal(this.route.snapshot.queryParamMap.get('setup') === '1');
  private readonly reviewedSetupSnapshot = signal<string | null>(null);
  readonly activeTab = signal<DetailTab>(
    this.route.snapshot.queryParamMap.get('tab') === 'availability' ? 'AVAILABILITY' : 'OVERVIEW',
  );
  readonly asset = signal<Asset | null>(null);
  readonly categories = signal<Category[]>([]);
  readonly availabilities = signal<Availability[]>([]);
  readonly loading = signal(true);
  readonly action = signal<string | null>(null);
  readonly error = signal<string | null>(null);
  readonly notice = signal<string | null>(null);
  readonly mediaError = signal<string | null>(null);
  readonly editingListing = signal(false);
  readonly listingFormSubmitted = signal(false);
  readonly selectedCategoryId = signal('');
  readonly attributeValues = signal<Record<string, unknown>>({});
  readonly showScheduleDialog = signal(false);
  readonly minimumScheduleStart = signal('');
  readonly scheduleFormSubmitted = signal(false);
  readonly editingAvailabilityId = signal<string | null>(null);
  readonly archiveConfirmation = signal(false);
  // Shown inside the confirmation, where the Seller is looking, not in the page banner.
  readonly archiveError = signal<string | null>(null);
  readonly cancelAvailabilityId = signal<string | null>(null);
  readonly mediaRemovalConfirmationId = signal<string | null>(null);
  readonly showSubmitConfirmation = signal(false);
  readonly submitError = signal<string | null>(null);
  readonly checkingTracking = signal(false);
  readonly trackingRequired = computed(() => this.asset()?.trackingMode === 'SIMULATED');
  readonly trackingSetupProblem = computed(() => {
    if (!this.trackingRequired()) return null;
    const asset = this.asset()!;
    if (
      asset.locationMode !== 'MOVING' ||
      !(asset.category ?? this.assetCategory())?.trackingEnabled
    ) {
      return 'Pelacakan simulasi memerlukan aset bergerak dan izin pelacakan pada kategori. Periksa informasi produk.';
    }
    if (!asset.trackingReadiness)
      return 'Kesiapan unit pelacakan belum dapat diperiksa. Coba periksa ulang.';
    const { registeredQuantity, requiredQuantity, ready } = asset.trackingReadiness;
    return ready
      ? null
      : `Siapkan unit pelacakan untuk seluruh stok terlebih dahulu (${registeredQuantity}/${requiredQuantity} unit).`;
  });
  readonly trackingQueryParams = computed(() => ({
    assetId: this.listingId,
    create: '1',
    setup: this.setupMode() ? '1' : null,
  }));
  readonly activeCategoryAttributes = selectActiveCategoryAttributes;
  readonly calendarCursor = signal(new Date(new Date().getFullYear(), new Date().getMonth(), 1));

  private wasConnected = false;

  readonly listingForm = this.fb.nonNullable.group({
    name: ['', [Validators.required, Validators.minLength(2), Validators.maxLength(160)]],
    description: ['', [Validators.maxLength(1000)]],
    termsText: ['', [Validators.maxLength(3000), listingTermsValidator]],
    categoryId: ['', [Validators.required]],
    baseLocation: ['', [Validators.required, Validators.minLength(2), Validators.maxLength(180)]],
    serviceArea: ['', [Validators.maxLength(300)]],
    defaultPriceAmount: this.fb.control<number | null>(null, [
      Validators.required,
      Validators.min(1),
    ]),
    depositAmount: [0, [Validators.min(0)]],
    bufferBeforeMinutes: [
      0,
      [Validators.required, Validators.min(0), Validators.max(10080), Validators.pattern(/^\d+$/)],
    ],
    bufferAfterMinutes: [
      0,
      [Validators.required, Validators.min(0), Validators.max(10080), Validators.pattern(/^\d+$/)],
    ],
    totalQuantity: [
      1,
      [Validators.required, Validators.min(1), Validators.max(10000), Validators.pattern(/^\d+$/)],
    ],
  });

  readonly scheduleForm = this.fb.nonNullable.group({
    operatingHours: this.fb.control<OperatingHours | null>(null),
    startAt: ['', [Validators.required]],
    endAt: ['', [Validators.required]],
    priceAmount: [0, [Validators.required, Validators.min(0)]],
    currency: ['IDR', [Validators.required, Validators.minLength(3), Validators.maxLength(3)]],
    status: ['AVAILABLE' as 'AVAILABLE' | 'BLOCKED', [Validators.required]],
    notes: ['', [Validators.maxLength(1000)]],
  });

  private readonly scheduleStartValue = toSignal(this.scheduleForm.controls.startAt.valueChanges, {
    initialValue: this.scheduleForm.controls.startAt.value,
  });
  private readonly scheduleEndValue = toSignal(this.scheduleForm.controls.endAt.valueChanges, {
    initialValue: this.scheduleForm.controls.endAt.value,
  });
  private readonly schedulePriceValue = toSignal(
    this.scheduleForm.controls.priceAmount.valueChanges,
    { initialValue: this.scheduleForm.controls.priceAmount.value },
  );
  readonly scheduleStatusValue = toSignal(this.scheduleForm.controls.status.valueChanges, {
    initialValue: this.scheduleForm.controls.status.value,
  });
  private readonly scheduleFormStatus = toSignal(this.scheduleForm.statusChanges, {
    initialValue: this.scheduleForm.status,
  });

  readonly selectedCategory = computed(
    () => this.categories().find((category) => category.id === this.selectedCategoryId()) || null,
  );
  readonly assetCategory = computed(() => {
    const asset = this.asset();
    if (!asset) return null;
    return this.categories().find((category) => category.id === asset.categoryId) || asset.category;
  });
  readonly imageUrl = computed(() => listingImageUrl(this.asset()));
  readonly media = computed(() =>
    [...(this.asset()?.media || [])].sort((left, right) => left.sortOrder - right.sortOrder),
  );
  readonly sortedAvailabilities = computed(() =>
    [...this.availabilities()].sort(
      (left, right) => new Date(left.startAt).getTime() - new Date(right.startAt).getTime(),
    ),
  );
  readonly upcomingAvailabilities = computed(() =>
    this.sortedAvailabilities()
      .filter((slot) => slot.status !== 'CANCELLED' && new Date(slot.endAt).getTime() > Date.now())
      .slice(0, 12),
  );
  readonly canEditListing = computed(() => {
    const status = this.asset()?.status;
    return Boolean(status && !['PENDING_APPROVAL', 'ARCHIVED'].includes(status));
  });
  readonly canSubmitListing = computed(() => {
    const status = this.asset()?.status;
    return Boolean(status && ['DRAFT', 'INVENTORY', 'REJECTED', 'INACTIVE'].includes(status));
  });
  readonly setupSubmitted = computed(() =>
    ['PENDING_APPROVAL', 'ACTIVE'].includes(this.asset()?.status || ''),
  );
  readonly showSetupGuide = computed(
    () => this.setupMode() && (this.canSubmitListing() || this.setupSubmitted()),
  );
  readonly hasPricedAvailability = computed(() =>
    this.availabilities().some(
      (slot) =>
        slot.status === 'AVAILABLE' &&
        new Date(slot.endAt).getTime() > Date.now() &&
        Number(slot.priceAmount) > 0,
    ),
  );
  private readonly setupSnapshot = computed(() =>
    JSON.stringify({ asset: this.asset(), availabilities: this.availabilities() }),
  );
  readonly setupReviewed = computed(() => this.reviewedSetupSnapshot() === this.setupSnapshot());
  readonly setupStep = computed(() => {
    if (this.setupSubmitted()) return 4;
    if (!this.imageUrl()) return 1;
    if (!this.hasPricedAvailability()) return 2;
    return this.setupReviewed() && !this.trackingSetupProblem() ? 4 : 3;
  });
  readonly setupSteps = computed(() => [
    {
      number: 1,
      label: 'Tambahkan media',
      complete: this.setupSubmitted() || Boolean(this.imageUrl()),
    },
    {
      number: 2,
      label: 'Atur jadwal & harga',
      complete: this.setupSubmitted() || this.hasPricedAvailability(),
    },
    {
      number: 3,
      label: 'Periksa kesiapan',
      complete: this.setupSubmitted() || (this.setupReviewed() && !this.trackingSetupProblem()),
    },
    { number: 4, label: 'Kirim produk', complete: this.setupSubmitted() },
  ]);
  readonly setupCompletedCount = computed(
    () => this.setupSteps().filter((step) => step.complete).length,
  );
  readonly setupHint = computed(() => {
    if (this.setupSubmitted()) {
      return this.asset()?.status === 'ACTIVE'
        ? 'Produk sudah aktif. Kelola jadwal dan pesanan dari halaman Seller.'
        : 'Produk sudah masuk antrean peninjauan. Hasil peninjauan akan muncul di notifikasi.';
    }
    switch (this.setupStep()) {
      case 1:
        return 'Mulai dengan foto yang membantu Buyer mengenali layanan. Foto pertama menjadi sampul produk.';
      case 2:
        return 'Tambahkan rentang waktu tersedia dan tarif sesuai satuan durasi kategori.';
      case 3:
        return (
          this.trackingSetupProblem() ||
          'Tinjau informasi, spesifikasi, foto, serta jadwal yang tersimpan sebelum mengirim produk.'
        );
      default:
        return 'Kirim produk untuk ditinjau sebelum tampil. Jika tinjauan otomatis aktif, produk langsung tayang.';
    }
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
    const todayKey = wibDateTime(Date.now()).slice(0, 10);
    const todayStart = parseWibDateTime(`${todayKey}T00:00`);

    return Array.from({ length: 42 }, (_, index) => {
      const date = new Date(gridStart);
      date.setDate(gridStart.getDate() + index);
      const key = this.dateKey(date);
      return {
        date,
        key,
        inCurrentMonth: date.getMonth() === cursor.getMonth(),
        today: key === todayKey,
        past: parseWibDateTime(`${key}T00:00`).getTime() < todayStart.getTime(),
      };
    });
  });
  readonly monthSlots = computed(() => {
    const cursor = this.calendarCursor();
    const monthPrefix = `${cursor.getFullYear()}-${pad(cursor.getMonth() + 1)}-01T00:00`;
    const monthStart = parseWibDateTime(monthPrefix).getTime();
    const nextMonth = new Date(cursor.getFullYear(), cursor.getMonth() + 1, 1);
    const nextPrefix = `${nextMonth.getFullYear()}-${pad(nextMonth.getMonth() + 1)}-01T00:00`;
    const monthEnd = parseWibDateTime(nextPrefix).getTime();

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
  readonly schedulePlanResult = computed(() =>
    planSellerAvailability({
      startAt: this.scheduleStartValue(),
      endAt: this.scheduleEndValue(),
      priceAmount: this.schedulePriceValue(),
      durationUnit: this.assetCategory()?.durationUnit,
      status: this.scheduleStatusValue(),
      existingAvailabilities: this.availabilities(),
      editingAvailabilityId: this.editingAvailabilityId(),
      requireFutureStart: !this.editingAvailabilityId(),
    }),
  );
  readonly scheduleValidationMessage = computed(() => {
    const result = this.schedulePlanResult();
    if (!result.error) return null;

    const messages: Record<Exclude<SellerAvailabilityPlanError, 'OVERLAPPING_SCHEDULE'>, string> = {
      INVALID_RANGE: 'Waktu selesai harus setelah waktu mulai.',
      START_NOT_FUTURE: 'Waktu mulai untuk jadwal baru harus berada di masa mendatang.',
      INVALID_PRICE: 'Tarif jadwal tersedia harus lebih besar dari nol.',
      UNSUPPORTED_DURATION_UNIT: 'Kategori harus menggunakan satuan jam, hari, malam, atau minggu.',
    };

    if (result.error !== 'OVERLAPPING_SCHEDULE') return messages[result.error];

    const conflict = result.conflictingAvailability;
    if (!conflict) return 'Rentang waktu bertabrakan dengan jadwal aktif lainnya.';

    const formatter = new Intl.DateTimeFormat('id-ID', {
      dateStyle: 'medium',
      timeStyle: 'short',
    });
    return `Bertabrakan dengan jadwal ${this.availabilityStatusLabel(conflict.status).toLowerCase()} pada ${formatter.format(new Date(conflict.startAt))} sampai ${formatter.format(new Date(conflict.endAt))}.`;
  });
  readonly canSaveAvailability = computed(() => {
    this.scheduleFormStatus();
    const result = this.schedulePlanResult();
    return this.scheduleForm.valid && Boolean(result.plan) && !result.error;
  });
  readonly readiness = computed<ReadinessItem[]>(() => {
    const asset = this.asset();
    if (!asset) return [];

    const category =
      this.categories().find((item) => item.id === asset.categoryId) || asset.category;
    const requiredIds = this.activeCategoryAttributes(category)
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
      { label: 'Foto sampul tersedia', complete: Boolean(this.imageUrl()) },
      {
        label: 'Jadwal tersedia dan tarif terisi',
        complete: this.hasPricedAvailability(),
      },
      ...(this.trackingRequired()
        ? [
            {
              label: asset.trackingReadiness
                ? `Unit pelacakan lengkap (${asset.trackingReadiness.registeredQuantity}/${asset.trackingReadiness.requiredQuantity} unit)`
                : 'Kesiapan unit pelacakan sudah diperiksa',
              complete: !this.trackingSetupProblem(),
            },
          ]
        : []),
    ];
  });
  readonly readinessCount = computed(() => this.readiness().filter((item) => item.complete).length);
  readonly incompleteReadiness = computed(() => this.readiness().filter((item) => !item.complete));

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
    this.destroyRef.onDestroy(() => this.loadSubscription?.unsubscribe());
    void this.uploadPolicy.load();
    const paramMap$ = this.route.paramMap ?? of(this.route.snapshot.paramMap);
    paramMap$
      .pipe(
        map((params) => params.get('id') || ''),
        distinctUntilChanged(),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe((id) => {
        this.listingId = id;
        this.load();
      });
  }

  @HostListener('document:keydown.escape')
  closeSubmitConfirmationFromKeyboard(): void {
    this.closeSubmitConfirmation();
  }

  load(): void {
    this.loadSubscription?.unsubscribe();
    if (!this.listingId) {
      this.error.set('Referensi produk tidak valid.');
      this.loading.set(false);
      return;
    }

    this.loading.set(true);
    this.showSubmitConfirmation.set(false);
    this.clearFeedback();

    this.loadSubscription = forkJoin({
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
          this.error.set(this.errorMessage(error, 'Detail produk belum dapat dimuat.')),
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

  toggleSetup(enabled: boolean): void {
    this.setupMode.set(enabled);
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { setup: enabled ? '1' : null },
      queryParamsHandling: 'merge',
      replaceUrl: true,
    });
  }

  goToSetupStep(step = this.setupStep()): void {
    if (this.action() || this.editingListing()) return;
    if (step === 4) {
      if (this.setupSubmitted()) this.toggleSetup(false);
      else this.openSubmitConfirmation();
      return;
    }
    this.setTab(step === 2 ? 'AVAILABILITY' : 'OVERVIEW');
    const target =
      step === 1 ? '.media-manager' : step === 2 ? '.availability-workspace' : '.readiness-panel';
    afterNextRender(
      () => {
        this.element.nativeElement.querySelector<HTMLElement>(target)?.focus();
      },
      { injector: this.injector },
    );
  }

  confirmSetupReview(): void {
    if (
      this.action() ||
      this.editingListing() ||
      this.setupStep() !== 3 ||
      this.trackingSetupProblem()
    )
      return;
    this.reviewedSetupSnapshot.set(this.setupSnapshot());
  }

  startRevision(): void {
    if (this.activeTab() !== 'OVERVIEW') this.setTab('OVERVIEW');
    this.startEditing();
  }

  openSubmitConfirmation(): void {
    if (!this.canSubmitListing() || this.action() !== null || this.editingListing()) return;
    this.clearFeedback();
    this.submitError.set(null);
    this.showSubmitConfirmation.set(true);
    if (this.trackingRequired()) this.refreshTrackingReadiness();
  }

  closeSubmitConfirmation(): void {
    if (this.action() === 'SUBMIT_LISTING') return;
    this.showSubmitConfirmation.set(false);
    this.submitError.set(null);
  }

  refreshTrackingReadiness(): void {
    if (this.checkingTracking() || this.action()) return;
    this.checkingTracking.set(true);
    this.api
      .getListing(this.listingId)
      .pipe(finalize(() => this.checkingTracking.set(false)))
      .subscribe({
        next: (asset) => {
          this.asset.set(asset);
          this.submitError.set(null);
        },
        error: (error) => {
          this.asset.update((asset) =>
            asset ? { ...asset, trackingReadiness: undefined } : asset,
          );
          this.showSubmitError(
            this.errorMessage(error, 'Kesiapan unit pelacakan belum dapat diperiksa.'),
          );
        },
      });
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
    if (this.selectedCategory()?.trackingEnabled !== true) {
      this.trackingMode.set('NONE');
    }
  }

  setLocationMode(mode: ListingLocationMode): void {
    this.locationMode.set(mode);
    if (mode !== 'MOVING') {
      this.trackingMode.set('NONE');
    }
  }

  updateAttribute(attribute: CategoryAttribute, event: Event): void {
    const target = event.target as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
    const value = parseAttributeInputValue(attribute, target);

    this.attributeValues.update((current) => {
      const next = { ...current };
      if (value === undefined || value === '') delete next[attribute.id];
      else next[attribute.id] = value;
      return next;
    });
  }

  attributeValue(attributeId: string): unknown {
    return (
      this.attributeValues()[attributeId] ??
      locationAttributeFallback(
        this.selectedCategory() ?? this.assetCategory(),
        attributeId,
        this.address() ? regionAddressLabel(this.address()!) : '',
      )
    );
  }

  attributeOptions(attribute: CategoryAttribute): string[] {
    return attributeOptions(attribute);
  }

  attributeInvalid(attribute: CategoryAttribute): boolean {
    if (!this.listingFormSubmitted()) return false;
    return isRequiredAttributeMissing(attribute, this.attributeValue(attribute.id));
  }

  saveListing(): void {
    const asset = this.asset();
    const category = this.selectedCategory();
    this.listingFormSubmitted.set(true);
    this.listingForm.markAllAsTouched();

    if (!asset || !category || this.listingForm.invalid || !this.dynamicAttributesValid(category)) {
      return;
    }
    // A pin moved but not confirmed would be lost silently; ask for a decision instead.
    const picker = this.locationPicker();
    // Compared with the form's own value, which updates at once, not the picker's input.
    this.pinPending.set(Boolean(picker && !samePoint(picker.draft(), this.mapPoint())));
    if (this.pinPending()) return;

    let attributeValues: CreateListingPayload['attributeValues'];
    try {
      attributeValues = buildListingAttributePayload(
        this.activeCategoryAttributes(category),
        (attributeId) => this.attributeValue(attributeId),
      );
    } catch {
      this.error.set('Nilai spesifikasi tambahan belum menggunakan format yang valid.');
      return;
    }

    const value = this.listingForm.getRawValue();
    const trackingAllowed = this.locationMode() === 'MOVING' && category.trackingEnabled === true;
    const effectiveTrackingMode = trackingAllowed ? this.trackingMode() : ('NONE' as const);
    const currentTrackingMode = asset.trackingMode ?? 'NONE';
    this.action.set('SAVE_LISTING');
    this.clearFeedback();

    this.api
      .updateListing(asset.id, {
        ...(effectiveTrackingMode !== null && effectiveTrackingMode !== currentTrackingMode
          ? { trackingMode: effectiveTrackingMode }
          : {}),
        name: value.name.trim(),
        description: value.description.trim() || null,
        terms: parseListingTerms(value.termsText),
        categoryId: category.id,
        assetType: asset.assetType,
        baseLocation: value.baseLocation.trim(),
        address: this.address() || undefined,
        // Only real changes: an omitted field keeps the stored mode and pin.
        ...(this.locationMode() !== (asset.locationMode ?? 'FIXED')
          ? { locationMode: this.locationMode() }
          : {}),
        ...(!samePoint(this.mapPoint(), asset.mapPoint ?? null)
          ? { mapPoint: this.mapPoint() }
          : {}),
        defaultPriceAmount:
          value.defaultPriceAmount && value.defaultPriceAmount > 0
            ? value.defaultPriceAmount
            : undefined,
        // 0 is sent so a Seller can remove a deposit.
        depositAmount: Math.max(0, value.depositAmount || 0),
        ...(value.bufferBeforeMinutes !== (asset.bufferBeforeMinutes ?? 0)
          ? { bufferBeforeMinutes: value.bufferBeforeMinutes }
          : {}),
        ...(value.bufferAfterMinutes !== (asset.bufferAfterMinutes ?? 0)
          ? { bufferAfterMinutes: value.bufferAfterMinutes }
          : {}),
        serviceArea: value.serviceArea.trim() || null,
        // Stock changes are checked against active unit reservations, so only send a real change.
        ...(value.totalQuantity !== (asset.totalQuantity ?? 1)
          ? { totalQuantity: value.totalQuantity }
          : {}),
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
              ? 'Perubahan tersimpan dan produk masuk antrean peninjauan.'
              : 'Perubahan produk berhasil disimpan.',
          );
        },
        error: (error) =>
          this.error.set(this.errorMessage(error, 'Perubahan produk belum dapat disimpan.')),
      });
  }

  submitListing(): void {
    const asset = this.asset();
    if (!asset || !this.canSubmitListing() || this.action() || this.checkingTracking()) return;
    if (this.trackingSetupProblem()) {
      this.showSubmitError(this.trackingSetupProblem()!);
      return;
    }
    if (this.incompleteReadiness().length) {
      this.showSubmitError('Lengkapi bagian yang ditandai sebelum mengirim produk.');
      return;
    }

    this.action.set('SUBMIT_LISTING');
    this.clearFeedback();
    this.submitError.set(null);
    this.api
      .submitListing(asset.id)
      .pipe(finalize(() => this.action.set(null)))
      .subscribe({
        next: (updated) => {
          this.asset.set(updated);
          this.showSubmitConfirmation.set(false);
          this.notice.set(
            updated.status === 'ACTIVE'
              ? 'Produk sudah aktif dan tampil di marketplace.'
              : 'Produk berhasil dikirim untuk ditinjau.',
          );
        },
        error: (error) => {
          const message = this.errorMessage(error, 'Produk belum dapat dikirim.');
          if (this.showSubmitConfirmation()) this.showSubmitError(message);
          else this.error.set(message);
        },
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
          this.notice.set('Produk dinonaktifkan dan tidak lagi tampil di katalog Buyer.');
        },
        error: (error) =>
          this.error.set(this.errorMessage(error, 'Produk belum dapat dinonaktifkan.')),
      });
  }

  uploadListingImage(event: Event): void {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';

    if (
      !file ||
      !this.canEditListing() ||
      this.media().length >= this.uploadPolicy.limits().listing.maxFiles!
    )
      return;
    this.mediaError.set(null);

    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      this.mediaError.set('Foto produk harus menggunakan format JPG, PNG, atau WebP.');
      return;
    }

    if (file.size > this.uploadPolicy.limits().listing.maxSizeBytes) {
      this.mediaError.set(`Ukuran foto produk maksimal ${this.uploadPolicy.sizeLabel('listing')}.`);
      return;
    }

    const previousStatus = this.asset()?.status;
    this.action.set('UPLOAD_MEDIA');
    this.clearFeedback();
    this.api
      .uploadListingImage(this.listingId, file)
      .pipe(finalize(() => this.action.set(null)))
      .subscribe({
        next: (updated) => {
          this.mediaError.set(null);
          this.asset.set(updated);
          this.notice.set(
            previousStatus === 'ACTIVE' && updated.status === 'DRAFT'
              ? 'Foto ditambahkan. Produk kembali menjadi draf dan perlu dikirim untuk ditinjau.'
              : 'Foto produk berhasil ditambahkan.',
          );
        },
        error: (error) =>
          this.mediaError.set(this.errorMessage(error, 'Foto produk belum berhasil diunggah.')),
      });
  }

  removeListingImage(media: AssetMedia): void {
    const asset = this.asset();
    if (!asset || !this.canEditListing()) return;

    const previousStatus = asset.status;
    this.action.set(`DELETE_MEDIA:${media.id}`);
    this.clearFeedback();
    this.mediaError.set(null);
    this.api
      .removeListingImage(asset.id, media.id)
      .pipe(finalize(() => this.action.set(null)))
      .subscribe({
        next: (updated) => {
          this.mediaError.set(null);
          this.asset.set(updated);
          this.mediaRemovalConfirmationId.set(null);
          this.notice.set(
            previousStatus === 'ACTIVE' && updated.status === 'DRAFT'
              ? 'Foto dihapus. Produk kembali menjadi draf dan perlu dikirim untuk ditinjau.'
              : 'Foto produk berhasil dihapus.',
          );
        },
        error: (error) =>
          this.mediaError.set(this.errorMessage(error, 'Foto produk belum dapat dihapus.')),
      });
  }

  makeListingImageCover(media: AssetMedia): void {
    const images = this.media();
    const index = images.findIndex((item) => item.id === media.id);

    if (index <= 0) return;

    this.persistMediaOrder(
      [images[index], ...images.filter((item) => item.id !== media.id)],
      'Foto utama produk berhasil diperbarui.',
    );
  }

  moveListingImage(media: AssetMedia, direction: -1 | 1): void {
    const images = [...this.media()];
    const currentIndex = images.findIndex((item) => item.id === media.id);
    const targetIndex = currentIndex + direction;

    if (currentIndex < 0 || targetIndex < 0 || targetIndex >= images.length) return;

    [images[currentIndex], images[targetIndex]] = [images[targetIndex], images[currentIndex]];
    this.persistMediaOrder(images, 'Urutan foto produk berhasil diperbarui.');
  }

  mediaUrl(media: AssetMedia): string | null {
    return listingMediaThumbnailUrl(media);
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
          this.notice.set('Produk telah diarsipkan.');
        },
        error: (error) =>
          this.archiveError.set(this.errorMessage(error, 'Produk belum dapat diarsipkan.')),
      });
  }

  toggleArchiveConfirmation(open: boolean): void {
    this.archiveError.set(null);
    this.archiveConfirmation.set(open);
  }

  openCreateSchedule(day?: CalendarDay): void {
    const asset = this.asset();
    if (!asset || asset.status === 'ARCHIVED' || day?.past) return;

    this.minimumScheduleStart.set(
      toLocalDateTime(new Date(Math.ceil((Date.now() + 1) / 60_000) * 60_000)),
    );
    const baseDate = day ? parseWibDateTime(`${day.key}T09:00`) : new Date();
    const range = defaultScheduleRange(baseDate);
    const fallbackPrice =
      this.asset()?.defaultPriceAmount ||
      this.availabilities().find(
        (item) => item.status === 'AVAILABLE' && Number(item.priceAmount) > 0,
      )?.priceAmount ||
      0;
    this.scheduleForm.reset({
      ...range,
      operatingHours: null,
      priceAmount: fallbackPrice,
      currency: 'IDR',
      status: 'AVAILABLE',
      notes: '',
    });
    this.editingAvailabilityId.set(null);
    this.scheduleFormSubmitted.set(false);
    this.clearFeedback();
    this.showScheduleDialog.set(true);
  }

  openEditSchedule(availability: Availability): void {
    if (!this.canManageAvailability(availability)) return;

    this.scheduleForm.reset({
      operatingHours: availability.operatingHours || null,
      startAt: toLocalDateTime(new Date(availability.startAt)),
      endAt: toLocalDateTime(new Date(availability.endAt)),
      priceAmount: availability.priceAmount || 0,
      currency: availability.currency,
      status: availability.status as 'AVAILABLE' | 'BLOCKED',
      notes: availability.notes || '',
    });
    this.editingAvailabilityId.set(availability.id);
    this.scheduleFormSubmitted.set(false);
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
    this.scheduleFormSubmitted.set(true);
    this.scheduleForm.markAllAsTouched();
    const planResult = this.schedulePlanResult();
    const plan = planResult.plan;
    if (!asset || this.scheduleForm.invalid || !plan || planResult.error) return;

    const value = this.scheduleForm.getRawValue();
    const payload: UpdateAvailabilityPayload = {
      operatingHours: value.operatingHours,
      startAt: plan.startAt,
      endAt: plan.endAt,
      priceAmount: value.priceAmount,
      currency: value.currency.toUpperCase(),
      status: value.status,
      notes: value.notes.trim() || null,
    };
    const availabilityId = this.editingAvailabilityId();
    const request = availabilityId
      ? this.api.updateAvailability(asset.id, availabilityId, payload)
      : this.api.createAvailability(asset.id, {
          operatingHours: value.operatingHours,
          startAt: plan.startAt,
          endAt: plan.endAt,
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
        this.scheduleFormSubmitted.set(false);
        this.notice.set(
          availabilityId
            ? 'Perubahan jadwal berhasil disimpan.'
            : 'Jadwal baru berhasil ditambahkan.',
        );
        if (!availabilityId && value.status === 'BLOCKED') {
          this.api.listAvailabilities(asset.id).subscribe({
            next: (result) => this.availabilities.set(result.items),
            error: () =>
              this.error.set(
                'Waktu sudah diblokir, tetapi kalender terbaru belum dapat dimuat. Buka kembali produk untuk melihat perubahan.',
              ),
          });
        }
      },
      error: (error) => this.error.set(this.errorMessage(error, 'Jadwal belum dapat disimpan.')),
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

  /** Time a window applies on this calendar day: its own start, or the daily opening time. */
  readonly slotTimeOnDay = slotTimeOnDay;

  slotsForDay(day: CalendarDay): Availability[] {
    const dayStart = parseWibDateTime(`${day.key}T00:00`);
    const dayEnd = new Date(dayStart.getTime() + 86_400_000);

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

  readonly durationHours = durationHours;

  pricingUnitLabel(): string {
    return rentalDurationUnitLabel(this.assetCategory()?.durationUnit);
  }

  readonly statusLabel = statusLabel;

  readonly statusDescription = statusDescription;

  readonly availabilityStatusLabel = availabilityStatusLabel;

  readonly attributeDisplayValue = attributeDisplayValue;

  private hydrateListingForm(asset: Asset): void {
    const address = storedAddress(asset.metadata);
    this.address.set(address);
    this.initialAddress.set(address);
    this.mapAddressSuggestion.set(null);
    this.locationMode.set(asset.locationMode ?? 'FIXED');
    this.trackingMode.set(asset.trackingMode ?? null);
    this.mapPoint.set(asset.mapPoint ?? null);
    this.pinPending.set(false);
    this.listingForm.reset({
      name: asset.name,
      description: asset.description || '',
      termsText: (asset.terms || []).join('\n'),
      categoryId: asset.categoryId || '',
      baseLocation: asset.baseLocation,
      serviceArea: asset.serviceArea || '',
      defaultPriceAmount: asset.defaultPriceAmount || null,
      depositAmount: asset.depositAmount || 0,
      bufferBeforeMinutes: asset.bufferBeforeMinutes ?? 0,
      bufferAfterMinutes: asset.bufferAfterMinutes ?? 0,
      totalQuantity: asset.totalQuantity ?? 1,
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
    return areRequiredAttributesValid(this.activeCategoryAttributes(category), (attributeId) =>
      this.attributeValue(attributeId),
    );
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

  private showSubmitError(message: string): void {
    this.submitError.set(message);
    afterNextRender(
      () =>
        this.element.nativeElement
          .querySelector<HTMLElement>('.submit-error')
          ?.scrollIntoView?.({ block: 'nearest' }),
      { injector: this.injector },
    );
  }

  private persistMediaOrder(images: AssetMedia[], successMessage: string): void {
    const asset = this.asset();
    if (!asset || !this.canEditListing() || this.action() !== null) return;

    const previousStatus = asset.status;
    this.action.set('REORDER_MEDIA');
    this.clearFeedback();
    this.mediaError.set(null);
    this.api
      .reorderListingImages(
        asset.id,
        images.map((media) => media.id),
      )
      .pipe(finalize(() => this.action.set(null)))
      .subscribe({
        next: (updated) => {
          this.mediaError.set(null);
          this.asset.set(updated);
          this.mediaRemovalConfirmationId.set(null);
          this.notice.set(
            previousStatus === 'ACTIVE' && updated.status === 'DRAFT'
              ? 'Urutan foto diperbarui. Produk kembali menjadi draf dan perlu dikirim untuk ditinjau.'
              : successMessage,
          );
        },
        error: (error) =>
          this.mediaError.set(
            this.errorMessage(error, 'Urutan foto produk belum dapat diperbarui.'),
          ),
      });
  }

  private errorMessage(error: unknown, fallback: string): string {
    const response = error as { error?: { message?: string } };
    return response?.error?.message || fallback;
  }
}
