import { ButtonDirective } from '../../shared/button/button.directive';
import { AppModal } from '../../shared/modal/modal';
import { AppFeedback } from '../../shared/feedback/feedback';
import { DatePipe } from '@angular/common';
import { TrackingChoice } from '../../shared/tracking-choice/tracking-choice';
import { DateTimeField } from '../../shared/date-time-field/date-time-field';
import { OperatingHoursEditor } from '../../shared/operating-hours-editor/operating-hours-editor';
import {
  Component,
  ElementRef,
  OnInit,
  computed,
  effect,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { focusFormError } from '../../core/form-error-focus';
import {
  readFormDraft,
  saveFormDraft,
  clearFormDraft,
  draftFormValues,
  draftAddress,
  draftMapPoint,
} from '../../core/form-draft';
import { LocationPicker, samePoint } from '../../shared/location-picker/location-picker';
import { toSignal } from '@angular/core/rxjs-interop';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { HostListener } from '@angular/core';
import { UnsavedChangesService } from '../../core/unsaved-changes.service';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { ReverseBidDraftService } from '../../core/reverse-bid-draft.service';
import { AppIcon } from '../../shared/icon/icon';
import { Observable, catchError, finalize, forkJoin, of, switchMap, tap } from 'rxjs';

import {
  Asset,
  AssetStatus,
  Availability,
  Category,
  CategoryAttribute,
  ListingLocationMode,
  MapPoint,
  PageResult,
  OperatingHours,
  BookingPolicy,
} from '../../core/models';
import { CreateListingPayload, SellerApiService } from '../../core/seller-api.service';
import { activeCategoryAttributes as selectActiveCategoryAttributes } from '../../core/category-attributes';
import { attributeOptionLabel, locationAttributeFallback } from '../../core/category-attributes';
import { rentalDurationUnitLabel } from '../../core/rental-booking';
import { serviceDurationLabel } from '../../core/service-pricing';
import { wibDateTime as toDatetimeLocalValue } from '../../core/wib-date-time';
import { listingThumbnailUrl } from '../../core/listing-media';
import { AddressPicker } from '../../shared/address-picker/address-picker';
import { RegionAddress, regionAddressLabel } from '../../core/region-address';
import { planSellerAvailability } from '../../core/seller-availability-plan';
import type { SellerAvailabilityPlanError } from '../../core/seller-availability-plan';

import { MoneyPipe } from '../../shared/money.pipe';
import { ToastService } from '../../shared/feedback/toast.service';

type SellerTab = 'LISTINGS' | 'SCHEDULES';
type ListingStatusFilter = AssetStatus | 'ALL';
type ListingCreatorStep = 1 | 2 | 3 | 4;

function toLocalDateTime(daysFromNow: number, hour: number): string {
  return `${toDatetimeLocalValue(Date.now() + daysFromNow * 86400000).slice(0, 10)}T${String(hour).padStart(2, '0')}:00`;
}

import { listingTermsValidator, parseListingTerms } from '../../core/listing-terms';

@Component({
  selector: 'app-assets-page',
  imports: [
    AppFeedback,
    AppModal,
    TrackingChoice,
    LocationPicker,
    AppIcon,
    MoneyPipe,
    DateTimeField,
    OperatingHoursEditor,
    AddressPicker,
    DatePipe,

    ReactiveFormsModule,
    RouterLink,
    ButtonDirective,
  ],
  templateUrl: './assets-page.html',
  styleUrls: ['./assets-page.scss', './assets-listing-wizard.scss', './assets-mobile.scss'],
})
export class AssetsPage implements OnInit {
  private readonly toast = inject(ToastService);
  private readonly host = inject(ElementRef<HTMLElement>);
  readonly serviceDurationLabel = serviceDurationLabel;
  readonly bookingPolicy = signal<BookingPolicy | null>(null);
  readonly sellerNeedsVerification = computed(() => {
    const policy = this.bookingPolicy();
    return Boolean(policy?.sellerKybRequired && policy.verificationStatus !== 'VERIFIED');
  });
  private get draftKey(): string {
    return `imani.listing-draft.${this.bookingPolicy()?.userId}.${this.bidFor || 'catalog'}`;
  }
  readonly attributeOptionLabel = attributeOptionLabel;
  readonly address = signal<RegionAddress | null>(null);
  readonly mapAddressSuggestion = signal<Partial<RegionAddress> | null>(null);
  readonly locationMode = signal<ListingLocationMode>('FIXED');
  readonly trackingMode = signal<'NONE' | 'SIMULATED'>('NONE');
  readonly mapPoint = signal<MapPoint | null>(null);
  readonly locationPicker = viewChild(LocationPicker);
  readonly pinPending = signal(false);
  // Compared with the form's own value, which updates at once, not the picker's input.
  private pinMovedWithoutConfirm(): boolean {
    const picker = this.locationPicker();
    return Boolean(picker && !samePoint(picker.draft(), this.mapPoint()));
  }
  setAddress(address: RegionAddress | null): void {
    this.address.set(address);
    this.listingForm.controls.baseLocation.setValue(address ? regionAddressLabel(address) : '');
  }
  readonly brokenThumbnailIds = signal(new Set<string>());
  thumbnailFor(asset: Asset): string | null {
    return this.brokenThumbnailIds().has(asset.id) ? null : listingThumbnailUrl(asset);
  }
  markThumbnailBroken(assetId: string): void {
    this.brokenThumbnailIds.update((ids) => new Set([...ids, assetId]));
  }
  private readonly fb = inject(FormBuilder);
  private readonly api = inject(SellerApiService);
  private readonly router = inject(Router);
  private readonly unsavedChanges = inject(UnsavedChangesService);
  private listingBaseline = '';

  private listingFingerprint(): string {
    return JSON.stringify([
      this.listingForm.getRawValue(),
      this.address(),
      this.attributeValues(),
      this.locationMode(),
      this.trackingMode(),
      this.mapPoint(),
    ]);
  }

  hasUnsavedChanges(): boolean {
    return (
      this.showListingCreator() &&
      !this.createdListing() &&
      this.listingBaseline !== this.listingFingerprint()
    );
  }

  canLeave(): boolean | Promise<boolean> {
    if (this.createdListing()) return true;
    if (this.action() === 'CREATE_LISTING') return false;
    return this.hasUnsavedChanges() ? this.unsavedChanges.confirm() : true;
  }

  @HostListener('window:beforeunload', ['$event'])
  protectUnsavedInput(event: BeforeUnloadEvent): void {
    if (this.hasUnsavedChanges()) {
      event.preventDefault();
      event.returnValue = '';
    }
  }
  private readonly route = inject(ActivatedRoute);
  private readonly bidDrafts = inject(ReverseBidDraftService);
  readonly bidFor = this.route.snapshot.queryParamMap.get('bidFor') || '';
  readonly inventoryMode = Boolean(this.bidFor && this.bidDrafts.read(this.bidFor));
  private readonly bidCategoryId = this.inventoryMode
    ? this.bidDrafts.read(this.bidFor)?.categoryId
    : null;
  readonly creatorCategories = computed(() =>
    this.inventoryMode
      ? this.categories().filter((category) => category.id === this.bidCategoryId)
      : this.categories(),
  );

  readonly activeTab = signal<SellerTab>('LISTINGS');
  readonly assets = signal<Asset[]>([]);
  readonly categories = signal<Category[]>([]);
  readonly availabilityByAsset = signal<Record<string, Availability[]>>({});
  readonly loading = signal(true);
  readonly loadFailed = signal(false);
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
  readonly listingCreatorStep = signal<ListingCreatorStep>(1);
  readonly listingCreatorMaxStep = signal<ListingCreatorStep>(1);
  readonly createdListing = signal<Asset | null>(null);
  readonly showScheduleCreator = signal(false);
  readonly scheduleFormSubmitted = signal(false);
  readonly archiveConfirmationId = signal<string | null>(null);
  readonly cancelSlotConfirmationId = signal<string | null>(null);
  readonly activeCategoryAttributes = selectActiveCategoryAttributes;
  readonly listingCreatorSteps: ReadonlyArray<{ number: ListingCreatorStep; label: string }> = [
    { number: 1, label: 'Kategori' },
    { number: 2, label: 'Informasi' },
    { number: 3, label: 'Spesifikasi' },
    { number: 4, label: 'Tinjau' },
  ];

  readonly listingForm = this.fb.nonNullable.group({
    name: ['', [Validators.required, Validators.minLength(2), Validators.maxLength(160)]],
    description: ['', [Validators.maxLength(1000)]],
    termsText: ['', [Validators.maxLength(3000), listingTermsValidator]],
    categoryId: ['', [Validators.required]],
    baseLocation: ['', [Validators.required, Validators.minLength(2), Validators.maxLength(180)]],
    serviceArea: ['', [Validators.maxLength(300)]],
    defaultPriceAmount: [0, [Validators.min(0)]],
    depositAmount: [0, [Validators.min(0)]],
    totalQuantity: [
      1,
      [Validators.required, Validators.min(1), Validators.max(10000), Validators.pattern(/^\d+$/)],
    ],
  });
  private readonly listingFormValue = toSignal(this.listingForm.valueChanges, {
    initialValue: this.listingForm.value,
  });
  private draftHydrated = false;

  constructor() {
    effect(() => {
      this.listingFormValue();
      if (
        this.draftHydrated &&
        this.bookingPolicy() &&
        this.showListingCreator() &&
        !this.createdListing()
      ) {
        saveFormDraft(this.draftKey, {
          form: this.listingForm.getRawValue(),
          address: this.address(),
          attributes: this.attributeValues(),
          locationMode: this.locationMode(),
          trackingMode: this.trackingMode(),
          mapPoint: this.mapPoint(),
        });
      }
    });
  }

  readonly scheduleForm = this.fb.nonNullable.group({
    operatingHours: this.fb.control<OperatingHours | null>(null),
    startAt: [toLocalDateTime(1, 9), [Validators.required]],
    endAt: [toLocalDateTime(1, 17), [Validators.required]],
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
  readonly completedAttributeCount = computed(() => {
    const category = this.selectedCategory();
    if (!category) return 0;
    return this.activeCategoryAttributes(category).filter((attribute) => {
      const value = this.attributeValue(attribute.id);
      return value !== undefined && value !== null && value !== '';
    }).length;
  });
  readonly selectedAsset = computed(
    () => this.assets().find((asset) => asset.id === this.selectedAssetId()) || null,
  );
  readonly selectedAssetCategory = computed(() => {
    const asset = this.selectedAsset();
    if (!asset) return null;
    return this.categories().find((category) => category.id === asset.categoryId) || asset.category;
  });
  readonly selectedAvailabilities = computed(() => {
    const assetId = this.selectedAssetId();
    if (!assetId) return [];

    return [...(this.availabilityByAsset()[assetId] || [])].sort(
      (left, right) => new Date(left.startAt).getTime() - new Date(right.startAt).getTime(),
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
        asset.serviceArea,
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
      draft: assets.filter((asset) => ['DRAFT', 'REJECTED', 'INACTIVE'].includes(asset.status))
        .length,
      totalSlots: allSlots.length,
      // Only periods that have not ended can still be booked.
      availableSlots: allSlots.filter(
        (slot) => slot.status === 'AVAILABLE' && Date.parse(slot.endAt) > Date.now(),
      ).length,
    };
  });
  readonly schedulePlanResult = computed(() =>
    planSellerAvailability({
      startAt: this.scheduleStartValue(),
      endAt: this.scheduleEndValue(),
      priceAmount: this.schedulePriceValue(),
      durationUnit: this.selectedAssetCategory()?.durationUnit,
      status: this.scheduleStatusValue(),
      existingAvailabilities: this.selectedAvailabilities(),
      requireFutureStart: true,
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
  readonly canCreateSchedule = computed(() => {
    this.scheduleFormStatus();
    const result = this.schedulePlanResult();
    return this.scheduleForm.valid && Boolean(result.plan) && !result.error;
  });

  ngOnInit(): void {
    this.api.getBookingPolicy().subscribe({
      next: (policy) => {
        this.bookingPolicy.set(policy);
        if (!this.showListingCreator() && readFormDraft(this.draftKey)) {
          this.openListingForm();
        } else if (this.showListingCreator() && !this.draftHydrated) {
          if (this.listingBaseline === this.listingFingerprint()) {
            this.restoreListingDraft();
          }
          this.draftHydrated = true;
        }
      },
      error: () =>
        this.error.set(
          'Ketentuan verifikasi belum dapat dimuat. Coba muat ulang sebelum menambahkan produk.',
        ),
    });
    this.load();
  }

  load(): void {
    this.loading.set(true);
    this.loadFailed.set(false);
    this.error.set(null);

    forkJoin({
      assets: this.api.listMyListings(),
      categories: this.api.listCategories(),
    })
      .pipe(
        tap(({ assets, categories }) => {
          this.assets.set(assets.items);
          this.categories.set(categories.items);

          if (
            !this.selectedAssetId() ||
            !assets.items.some((asset) => asset.id === this.selectedAssetId())
          ) {
            this.selectedAssetId.set(assets.items[0]?.id || null);
          }
        }),
        switchMap(({ assets }) => this.loadAvailabilityRequests(assets.items)),
        finalize(() => this.loading.set(false)),
      )
      .subscribe({
        next: (result) => {
          this.loadFailed.set(false);
          const availabilityMap = Object.fromEntries(
            Object.entries(result).map(([assetId, response]) => [assetId, response.items]),
          );
          this.availabilityByAsset.set(availabilityMap);
          if (this.inventoryMode && !this.showListingCreator()) {
            this.openListingForm();
            const categoryId = this.bidDrafts.read(this.bidFor)?.categoryId;
            if (categoryId && this.categories().some((category) => category.id === categoryId)) {
              this.selectCategory(categoryId);
            }
            this.listingBaseline = this.listingFingerprint();
          }
        },
        error: (error) => {
          this.loadFailed.set(true);
          this.error.set(this.errorMessage(error, 'Workspace Seller belum dapat dimuat.'));
        },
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

  openListingForm(): void {
    if (this.sellerNeedsVerification()) {
      this.error.set('Lengkapi verifikasi usaha sebelum menambahkan produk.');
      return;
    }
    this.address.set(null);
    this.mapAddressSuggestion.set(null);
    this.locationMode.set('FIXED');
    this.trackingMode.set('NONE');
    this.mapPoint.set(null);
    this.pinPending.set(false);
    this.listingForm.reset({
      name: '',
      description: '',
      termsText: '',
      categoryId: '',
      baseLocation: '',
      serviceArea: '',
      defaultPriceAmount: 0,
      depositAmount: 0,
      totalQuantity: 1,
    });
    this.selectedCategoryId.set('');
    this.attributeValues.set({});
    this.listingFormSubmitted.set(false);
    this.listingCreatorStep.set(1);
    this.listingCreatorMaxStep.set(1);
    this.createdListing.set(null);
    this.listingBaseline = this.listingFingerprint();
    this.clearFeedback();
    this.draftHydrated = false;
    this.showListingCreator.set(true);
    if (this.bookingPolicy()) {
      this.restoreListingDraft();
      this.draftHydrated = true;
    }
  }

  private restoreListingDraft(): void {
    const saved = readFormDraft(this.draftKey);
    if (!saved) return;
    this.listingForm.patchValue(draftFormValues(this.listingForm.getRawValue(), saved['form']));
    this.selectedCategoryId.set(this.listingForm.controls.categoryId.value);
    this.address.set(draftAddress(saved['address']));
    if (saved['attributes'] && typeof saved['attributes'] === 'object')
      this.attributeValues.set(saved['attributes'] as Record<string, unknown>);
    if (saved['locationMode'] === 'MOVING') this.locationMode.set('MOVING');
    if (saved['trackingMode'] === 'SIMULATED') this.trackingMode.set('SIMULATED');
    this.mapPoint.set(draftMapPoint(saved['mapPoint']));
    this.notice.set('Draf terakhir dipulihkan. Periksa kembali informasi sebelum menyimpan.');
  }

  closeListingForm(): void {
    if (this.action() === 'CREATE_LISTING') return;
    const close = (leave: boolean) => {
      if (!leave) return;
      this.showListingCreator.set(false);
      if (this.inventoryMode) this.returnToBid();
    };
    const decision = this.canLeave();
    if (typeof decision === 'boolean') close(decision);
    else void decision.then(close);
  }

  private returnToBid(assetId?: string): void {
    if (assetId) this.bidDrafts.selectAsset(this.bidFor, assetId);
    void this.router.navigate(['/seller/requests', this.bidFor, 'bid'], { replaceUrl: true });
  }

  chooseCategory(event: Event): void {
    this.selectCategory((event.target as HTMLSelectElement).value);
  }

  selectCategory(categoryId: string): void {
    const bidCategory = this.bidCategoryId;
    if (bidCategory && categoryId !== bidCategory) {
      this.error.set('Kategori aset harus sama dengan kategori kebutuhan Buyer.');
      return;
    }
    if (categoryId === this.selectedCategoryId()) return;
    this.listingForm.controls.categoryId.setValue(categoryId);
    this.selectedCategoryId.set(categoryId);
    this.attributeValues.set({});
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

  goToListingCreatorStep(step: ListingCreatorStep): void {
    if (step > this.listingCreatorMaxStep() || this.action() === 'CREATE_LISTING') return;
    this.listingCreatorStep.set(step);
  }

  previousListingCreatorStep(): void {
    const previous = Math.max(1, this.listingCreatorStep() - 1) as ListingCreatorStep;
    this.listingCreatorStep.set(previous);
  }

  nextListingCreatorStep(): void {
    const step = this.listingCreatorStep();
    if (!this.validateListingCreatorStep(step) || step === 4) {
      focusFormError(this.host.nativeElement);
      return;
    }

    const next = (step + 1) as ListingCreatorStep;
    this.listingCreatorStep.set(next);
    if (next > this.listingCreatorMaxStep()) this.listingCreatorMaxStep.set(next);
  }

  continueCreatedListing(): void {
    const listing = this.createdListing();
    if (!listing) return;
    this.showListingCreator.set(false);
    void this.router.navigate(['/assets', listing.id], { queryParams: { setup: '1' } });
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
    return (
      this.attributeValues()[attributeId] ??
      locationAttributeFallback(
        this.selectedCategory(),
        attributeId,
        this.address() ? regionAddressLabel(this.address()!) : '',
      )
    );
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
    if (this.action()) return;
    this.listingFormSubmitted.set(true);
    this.listingForm.markAllAsTouched();

    const category = this.selectedCategory();
    if (this.listingForm.invalid || !category || !this.dynamicAttributesValid(category)) {
      this.error.set('Periksa informasi aset dan spesifikasi wajib sebelum menyimpan.');
      focusFormError(this.host.nativeElement);
      return;
    }

    let attributeValues: CreateListingPayload['attributeValues'];
    try {
      attributeValues = this.activeCategoryAttributes(category)
        .filter((attribute) => this.attributeValue(attribute.id) !== undefined)
        .map((attribute) => ({
          categoryAttributeId: attribute.id,
          value: this.normalizedAttributeValue(attribute, this.attributeValue(attribute.id)),
        }));
    } catch {
      this.error.set('Nilai atribut JSON belum menggunakan format yang valid.');
      return;
    }

    const value = this.listingForm.getRawValue();
    const matchingAssetType =
      this.assets().find((asset) => asset.categoryId === category.id)?.assetType || 'OTHER';
    this.action.set('CREATE_LISTING');
    this.clearFeedback();

    this.api
      .createListing({
        ...(this.inventoryMode ? { purpose: 'INVENTORY' as const } : {}),
        name: value.name.trim(),
        description: value.description.trim() || undefined,
        terms: parseListingTerms(value.termsText),
        categoryId: category.id,
        assetType: matchingAssetType,
        baseLocation: value.baseLocation.trim(),
        address: this.address() || undefined,
        locationMode: this.locationMode(),
        trackingMode:
          this.locationMode() === 'MOVING' && category.trackingEnabled === true
            ? this.trackingMode()
            : 'NONE',
        ...(this.mapPoint() ? { mapPoint: this.mapPoint() } : {}),
        defaultPriceAmount: value.defaultPriceAmount > 0 ? value.defaultPriceAmount : undefined,
        depositAmount: value.depositAmount > 0 ? value.depositAmount : undefined,
        serviceArea: value.serviceArea.trim() || undefined,
        totalQuantity: value.totalQuantity,
        attributeValues,
      })
      .pipe(finalize(() => this.action.set(null)))
      .subscribe({
        next: (asset) => {
          clearFormDraft(this.draftKey);
          this.createdListing.set(asset);
          if (this.inventoryMode) {
            this.returnToBid(asset.id);
            return;
          }
          this.assets.update((assets) => [asset, ...assets]);
          this.availabilityByAsset.update((map) => ({ ...map, [asset.id]: [] }));
          this.selectedAssetId.set(asset.id);
          this.createdListing.set(asset);
          this.notice.set(`Draf “${asset.name}” berhasil dibuat.`);
        },
        error: (error) => this.error.set(this.errorMessage(error, 'Produk belum berhasil dibuat.')),
      });
  }

  listingTermsPreview(): string[] {
    return parseListingTerms(this.listingForm.controls.termsText.value);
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
              ? `Produk “${updated.name}” sudah aktif.`
              : `Produk “${updated.name}” sudah dikirim untuk ditinjau.`,
          );
        },
        error: (error) => this.error.set(this.errorMessage(error, 'Produk belum dapat dikirim.')),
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
          this.toast.success(`Produk “${updated.name}” telah diarsipkan.`);
        },
        error: (error) =>
          this.error.set(this.errorMessage(error, 'Produk belum dapat diarsipkan.')),
      });
  }

  openScheduleForm(): void {
    const asset = this.selectedAsset();
    if (!asset || asset.status === 'ARCHIVED') return;

    this.scheduleForm.reset({
      operatingHours: null,
      startAt: toLocalDateTime(1, 9),
      endAt: toLocalDateTime(1, 17),
      priceAmount:
        this.assets().find((asset) => asset.id === this.selectedAssetId())?.defaultPriceAmount || 0,
      currency: 'IDR',
      status: 'AVAILABLE',
      notes: '',
    });
    this.scheduleFormSubmitted.set(false);
    this.clearFeedback();
    this.showScheduleCreator.set(true);
  }

  closeScheduleForm(): void {
    if (this.action() !== 'CREATE_SCHEDULE') this.showScheduleCreator.set(false);
  }

  createSchedule(): void {
    const asset = this.selectedAsset();
    this.scheduleFormSubmitted.set(true);
    this.scheduleForm.markAllAsTouched();
    const planResult = this.schedulePlanResult();
    const plan = planResult.plan;
    if (!asset || this.scheduleForm.invalid || !plan || planResult.error) return;

    const value = this.scheduleForm.getRawValue();
    this.action.set('CREATE_SCHEDULE');
    this.clearFeedback();
    this.api
      .createAvailability(asset.id, {
        operatingHours: value.operatingHours,
        startAt: plan.startAt,
        endAt: plan.endAt,
        priceAmount: value.priceAmount,
        currency: value.currency.toUpperCase(),
        status: value.status,
        notes: value.notes.trim() || undefined,
      })
      .pipe(finalize(() => this.action.set(null)))
      .subscribe({
        next: (availability) => {
          this.availabilityByAsset.update((map) => ({
            ...map,
            [asset.id]: [...(map[asset.id] || []), availability],
          }));
          this.showScheduleCreator.set(false);
          this.toast.success('Jadwal baru berhasil ditambahkan.');
          if (value.status === 'BLOCKED') {
            this.api.listAvailabilities(asset.id).subscribe({
              next: (result) =>
                this.availabilityByAsset.update((map) => ({ ...map, [asset.id]: result.items })),
              error: () =>
                this.error.set(
                  'Waktu sudah diblokir, tetapi kalender terbaru belum dapat dimuat. Buka kembali produk untuk melihat perubahan.',
                ),
            });
          }
        },
        error: (error) =>
          this.error.set(this.errorMessage(error, 'Jadwal belum berhasil ditambahkan.')),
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
            [asset.id]: (map[asset.id] || []).map((slot) =>
              slot.id === updated.id ? updated : slot,
            ),
          }));
          this.cancelSlotConfirmationId.set(null);
          this.notice.set('Jadwal telah dibatalkan.');
        },
        error: (error) =>
          this.error.set(this.errorMessage(error, 'Jadwal belum dapat dibatalkan.')),
      });
  }

  canSubmit(asset: Asset): boolean {
    return ['DRAFT', 'INVENTORY', 'REJECTED', 'INACTIVE'].includes(asset.status);
  }

  slotCount(assetId: string): number {
    return (this.availabilityByAsset()[assetId] || []).length;
  }

  availableSlotCount(assetId: string): number {
    return (this.availabilityByAsset()[assetId] || []).filter((slot) => slot.status === 'AVAILABLE')
      .length;
  }

  statusLabel(status: AssetStatus): string {
    const labels: Record<AssetStatus, string> = {
      INVENTORY: 'Aset internal',
      DRAFT: 'Draf',
      PENDING_APPROVAL: 'Menunggu tinjauan',
      ACTIVE: 'Aktif',
      REJECTED: 'Perlu revisi',
      INACTIVE: 'Nonaktif',
      ARCHIVED: 'Diarsipkan',
    };
    return labels[status];
  }

  availabilityStatusLabel(status: Availability['status']): string {
    return {
      AVAILABLE: 'Tersedia',
      RESERVED: 'Dipesan',
      BLOCKED: 'Diblokir',
      CANCELLED: 'Dibatalkan',
    }[status];
  }

  durationHours(availability: Availability): number {
    return Math.max(
      1,
      Math.round(
        (new Date(availability.endAt).getTime() - new Date(availability.startAt).getTime()) /
          3_600_000,
      ),
    );
  }

  pricingUnitLabel(): string {
    return rentalDurationUnitLabel(this.selectedAssetCategory()?.durationUnit);
  }

  categoryDurationLabel(category: Category): string {
    return rentalDurationUnitLabel(category.durationUnit);
  }

  creatorAttributeValue(attribute: CategoryAttribute): string {
    const value = this.attributeValue(attribute.id);
    const labels: Record<string, string> = {
      NEW: 'Baru',
      GOOD: 'Baik',
      FAIR: 'Cukup',
      STANDARD: 'Standar',
      SECURE: 'Aman',
      PRIORITY: 'Prioritas',
    };
    if (typeof value === 'boolean') return value ? 'Ya' : 'Tidak';
    if (Array.isArray(value)) return value.join(', ');
    if (value && typeof value === 'object') return Object.values(value).join(' x ');
    if (typeof value === 'string' && labels[value]) return labels[value];
    return attributeOptionLabel(String(value ?? 'Belum diisi'), attribute.options);
  }

  minimumScheduleStart(): string {
    return toDatetimeLocalValue(new Date(Math.ceil((Date.now() + 1) / 60_000) * 60_000));
  }

  private loadAvailabilityRequests(
    assets: Asset[],
  ): Observable<Record<string, PageResult<Availability>>> {
    if (assets.length === 0) return of({});

    const requests: Record<string, Observable<PageResult<Availability>>> = {};
    for (const asset of assets) {
      requests[asset.id] = this.api.listAvailabilities(asset.id).pipe(
        catchError(() =>
          of({
            items: [],
            meta: { page: 1, limit: 100, total: 0, totalPages: 0 },
          }),
        ),
      );
    }
    return forkJoin(requests);
  }

  private dynamicAttributesValid(category: Category): boolean {
    return this.activeCategoryAttributes(category).every((attribute) => {
      if (!attribute.isRequired) return true;
      const value = this.attributeValue(attribute.id);
      return value !== undefined && value !== null && value !== '';
    });
  }

  private validateListingCreatorStep(step: ListingCreatorStep): boolean {
    if (step === 1) {
      this.listingForm.controls.categoryId.markAsTouched();
      return this.listingForm.controls.categoryId.valid && Boolean(this.selectedCategory());
    }

    if (step === 2) {
      this.listingForm.controls.name.markAsTouched();
      this.listingForm.controls.baseLocation.markAsTouched();
      this.listingForm.controls.totalQuantity.markAsTouched();
      this.listingForm.controls.defaultPriceAmount.markAsTouched();
      // A pin moved but not confirmed would be lost silently; ask for a decision instead.
      this.pinPending.set(this.pinMovedWithoutConfirm());
      return (
        !this.pinPending() &&
        this.listingForm.controls.name.valid &&
        this.listingForm.controls.baseLocation.valid &&
        this.listingForm.controls.totalQuantity.valid &&
        this.listingForm.controls.defaultPriceAmount.valid
      );
    }

    if (step === 3) {
      this.listingFormSubmitted.set(true);
      const category = this.selectedCategory();
      return Boolean(category && this.dynamicAttributesValid(category));
    }

    return this.listingForm.valid && Boolean(this.selectedCategory());
  }

  private normalizedAttributeValue(attribute: CategoryAttribute, value: unknown): unknown {
    if (attribute.attributeType?.valueType === 'JSON' && typeof value === 'string')
      return JSON.parse(value);
    return value;
  }

  private replaceAsset(updated: Asset): void {
    this.assets.update((assets) =>
      assets.map((asset) => (asset.id === updated.id ? updated : asset)),
    );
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
