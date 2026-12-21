import { ButtonDirective } from '../../shared/button/button.directive';
import { DatePipe } from '@angular/common';
import {
  Component,
  DestroyRef,
  ElementRef,
  HostListener,
  OnDestroy,
  OnInit,
  computed,
  effect,
  inject,
  signal,
  untracked,
} from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { Observable, Subscription, finalize, forkJoin, map, of, switchMap, tap } from 'rxjs';
import { buyerNeedsVerification } from '../../core/booking-policy';
import { CatalogIndexService } from '../../core/catalog-index.service';
import {
  clearFormDraft,
  draftAddress,
  draftFormValues,
  readFormDraft,
  saveFormDraft,
} from '../../core/form-draft';
import { focusFormError } from '../../core/form-error-focus';
import { NotificationRealtimeService } from '../../core/notification-realtime.service';
import { isNoPreference } from '../../core/request-preference';
import { requestReferenceImages } from '../../core/request-reference-images';
import { UnsavedChangesService } from '../../core/unsaved-changes.service';
import { AppFeedback } from '../../shared/feedback/feedback';
import { ToastService } from '../../shared/feedback/toast.service';
import { AppIcon } from '../../shared/icon/icon';
import { AppModal } from '../../shared/modal/modal';
import { Showcase, ShowcaseSide, ShowcaseSlide } from '../../shared/showcase/showcase';

import {
  attributeOptionLabel,
  isPrimaryLocationAttribute,
  locationAttributeFallback,
  activeCategoryAttributes as selectActiveCategoryAttributes,
} from '../../core/category-attributes';
import {
  BuyerRequestWorkspaceFacets,
  BuyerRequestWorkspaceFilters,
  BuyerRequestWorkspacePage,
  CreateServiceRequestPayload,
  MarketApiService,
} from '../../core/market-api.service';
import {
  Auction,
  Bid,
  BookingPolicy,
  Category,
  CategoryAttribute,
  RequestedAttributeValue,
  ReverseFulfillmentMode,
  ServiceRequest,
  ServiceRequestStatus,
} from '../../core/models';
import { RegionAddress, regionAddressLabel } from '../../core/region-address';
import { quantityRangeLabel } from '../../core/rental-capacity';
import { serviceDurationLabel } from '../../core/service-pricing';
import {
  nextWibMinute,
  parseWibDateTime,
  shiftWibMinute,
  wibDateTime,
} from '../../core/wib-date-time';
import { BookingRangePipe } from '../../shared/booking-range.pipe';
import { DateTimeField } from '../../shared/date-time-field/date-time-field';
import { BuyerRequestCard } from './buyer-request-card/buyer-request-card';
import { BuyerRequestCreateWizard } from './buyer-request-create-wizard/buyer-request-create-wizard';
import { BuyerRequestDetailView } from './buyer-request-detail-view/buyer-request-detail-view';

import { LoadMore } from '../../shared/load-more/load-more';
import { MoneyInputDirective } from '../../shared/money-input.directive';
import { MoneyPipe } from '../../shared/money.pipe';
import { Spinner } from '../../shared/spinner/spinner';
import {
  attributeDisplay,
  auctionStatusLabel,
  bidStatusLabel,
  offeredValue,
  orderStatusLabel,
  requestStatusLabel,
  workflowStage,
} from './buyer-requests-format';

type RequestFilter = 'ALL' | 'ACTIVE' | 'HISTORY' | 'BIDDING' | 'SELECTED' | ServiceRequestStatus;

type RequestSort = 'UPDATED_DESC' | 'SERVICE_ASC' | 'BUDGET_DESC';

function toLocalDateTime(date: Date): string {
  return wibDateTime(date);
}

function localDateTime(daysFromNow: number, hour: number): string {
  const day = wibDateTime(Date.now() + daysFromNow * 86400000).slice(0, 10);
  return `${day}T${String(hour).padStart(2, '0')}:00`;
}

@Component({
  selector: 'app-buyer-requests-page',
  imports: [
    AppFeedback,
    AppModal,
    Showcase,
    Spinner,
    LoadMore,
    AppIcon,
    MoneyPipe,
    MoneyInputDirective,
    BookingRangePipe,
    DateTimeField,
    DatePipe,

    ReactiveFormsModule,
    RouterLink,
    BuyerRequestCard,
    BuyerRequestCreateWizard,
    BuyerRequestDetailView,
    ButtonDirective,
  ],
  templateUrl: './buyer-requests-page.html',
  styleUrls: [
    './buyer-requests-page.scss',
    './buyer-requests-mobile.scss',
    './buyer-requests-dialogs.scss',
  ],
})
export class BuyerRequestsPage implements OnInit, OnDestroy {
  private readonly host = inject(ElementRef<HTMLElement>);
  readonly isNoPreference = isNoPreference;
  canChooseNoPreference(attribute: CategoryAttribute): boolean {
    return ['TEXT', 'SINGLE_SELECT'].includes(attribute.attributeType?.valueType || '');
  }
  setNoPreference(attribute: CategoryAttribute, event: Event): void {
    this.attributeValues.update((values) => {
      const next = { ...values };
      if ((event.target as HTMLInputElement).checked) next[attribute.id] = { preference: 'ANY' };
      else delete next[attribute.id];
      return next;
    });
  }
  private readonly realtime = inject(NotificationRealtimeService);
  private readonly toast = inject(ToastService);
  private readonly destroyRef = inject(DestroyRef);
  private wasConnected = false;
  private offerRefreshRevision = 0;
  readonly bookingPolicy = signal<BookingPolicy | null>(null);
  private get draftKey(): string {
    return `imani.request-draft.${this.bookingPolicy()?.userId}`;
  }
  needsVerification(): boolean {
    return buyerNeedsVerification(
      this.bookingPolicy(),
      Number(this.requestForm.controls.maxBudget.value),
    );
  }
  private readonly unsavedChanges = inject(UnsavedChangesService);
  private requestBaseline = '';
  private requestSaved = false;

  private requestFingerprint(): string {
    return JSON.stringify([
      this.requestForm.getRawValue(),
      this.address(),
      this.destinationAddress(),
      this.hasDestination(),
      this.attributeValues(),
    ]);
  }

  hasUnsavedChanges(): boolean {
    return (
      this.createMode() &&
      !this.requestSaved &&
      Boolean(this.requestBaseline) &&
      this.requestBaseline !== this.requestFingerprint()
    );
  }

  canLeave(): boolean | Promise<boolean> {
    if (this.requestSaved) return true;
    if (this.action() === 'CREATE_REQUEST') return false;
    return this.hasUnsavedChanges() ? this.unsavedChanges.confirm() : true;
  }

  @HostListener('window:beforeunload', ['$event'])
  protectUnsavedInput(event: BeforeUnloadEvent): void {
    if (this.hasUnsavedChanges()) {
      event.preventDefault();
      event.returnValue = '';
    }
  }
  readonly serviceDurationLabel = serviceDurationLabel;
  readonly wibDateTime = wibDateTime;
  readonly shiftWibMinute = shiftWibMinute;
  readonly parseWibDateTime = parseWibDateTime;
  isoFromWib(value: string): string | null {
    const date = parseWibDateTime(value);
    return Number.isFinite(date.getTime()) ? date.toISOString() : null;
  }
  futureServiceMin(): string {
    return nextWibMinute();
  }
  readonly attributeOptionLabel = attributeOptionLabel;
  readonly address = signal<RegionAddress | null>(null);
  readonly addressDraft = signal<Partial<RegionAddress> | null>(null);
  readonly addressEdited = signal(false);
  readonly hasDestination = signal(false);
  readonly destinationAddress = signal<RegionAddress | null>(null);
  readonly destinationAddressDraft = signal<Partial<RegionAddress> | null>(null);
  setDestinationAddress(address: RegionAddress | null): void {
    this.destinationAddress.set(address);
    this.requestForm.controls.destinationLocation.setValue(
      address ? regionAddressLabel(address) : '',
    );
  }
  setDestinationAddressDraft(draft: Partial<RegionAddress> | null): void {
    this.destinationAddressDraft.set(draft);
  }
  setAddress(address: RegionAddress | null): void {
    this.addressEdited.set(true);
    this.address.set(address);
    this.requestForm.controls.originLocation.setValue(address ? regionAddressLabel(address) : '');
  }
  setAddressDraft(draft: Partial<RegionAddress> | null): void {
    this.addressEdited.set(true);
    this.addressDraft.set(draft);
  }
  toggleDestination(event: Event): void {
    const enabled = (event.target as HTMLInputElement).checked;
    this.hasDestination.set(enabled);
    if (!enabled) {
      this.setDestinationAddress(null);
      this.setDestinationAddressDraft(null);
    }
  }
  readonly pageSize = 6;
  private readonly fb = inject(FormBuilder);
  private readonly api = inject(MarketApiService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private searchTimer: ReturnType<typeof setTimeout> | null = null;
  private workspaceSubscription: Subscription | null = null;
  private requestPageSubscription: Subscription | null = null;
  private detailSubscription: Subscription | null = null;
  private workspaceSequence = 0;
  private fetchedDetailId: string | null = null;

  readonly requests = signal<ServiceRequest[]>([]);
  readonly auctions = signal<Auction[]>([]);
  readonly bidsByAuction = signal<Record<string, Bid[]>>({});
  readonly categories = signal<Category[]>([]);
  readonly loading = signal(true);
  readonly loadFailed = signal(false);
  readonly action = signal<string | null>(null);
  readonly error = signal<string | null>(null);
  readonly notice = signal<string | null>(null);
  readonly query = signal('');
  readonly mobileFiltersOpen = signal(false);
  readonly statusFilter = signal<RequestFilter>('ALL');
  readonly categoryFilter = signal('ALL');
  readonly sortMode = signal<RequestSort>('UPDATED_DESC');
  readonly requestPage = signal(1);
  readonly requestTotal = signal(0);
  readonly loadingMore = signal(false);
  readonly loadMoreFailed = signal(false);
  readonly requestFacets = signal<BuyerRequestWorkspaceFacets>({
    all: 0,
    active: 0,
    drafts: 0,
    bidding: 0,
    selected: 0,
    completed: 0,
  });
  readonly createStep = signal<1 | 2 | 3>(1);
  // The schedule fields start with a suggestion; the summary shows it only after step 2.
  readonly scheduleSeen = signal(false);
  readonly routeRequestId = toSignal(
    this.route.paramMap.pipe(map((params) => params.get('requestId'))),
    { initialValue: this.route.snapshot.paramMap.get('requestId') },
  );
  readonly createMode = computed(() => this.routeRequestId() === 'new');
  readonly detailMode = computed(
    () => Boolean(this.routeRequestId()) && this.routeRequestId() !== 'new',
  );
  readonly listMode = computed(() => !this.createMode() && !this.detailMode());
  readonly selectedRequestId = computed(() => this.routeRequestId());
  readonly selectedCategoryId = signal('');
  readonly attributeValues = signal<Record<string, unknown>>({});
  readonly showAuctionDialog = signal(false);
  readonly requestFormSubmitted = signal(false);
  readonly auctionFormSubmitted = signal(false);
  readonly winnerConfirmationId = signal<string | null>(null);
  readonly cancelRequestConfirmationId = signal<string | null>(null);
  readonly cancelAuctionConfirmationId = signal<string | null>(null);
  readonly activeCategoryAttributes = selectActiveCategoryAttributes;
  requestInputAttributes(category: Category): CategoryAttribute[] {
    return this.activeCategoryAttributes(category).filter(
      (attribute) => !isPrimaryLocationAttribute(category, attribute),
    );
  }

  readonly requestForm = this.fb.nonNullable.group({
    categoryId: ['', Validators.required],
    title: ['', [Validators.required, Validators.minLength(3), Validators.maxLength(180)]],
    description: ['', [Validators.required, Validators.minLength(2), Validators.maxLength(1000)]],
    originLocation: ['', [Validators.maxLength(180)]],
    destinationLocation: ['', [Validators.maxLength(180)]],
    startAt: [localDateTime(4, 9), Validators.required],
    endAt: [localDateTime(4, 17), Validators.required],
    biddingEndAt: [localDateTime(3, 9), Validators.required],
    maxBudget: this.fb.control<number | null>(null, [Validators.required, Validators.min(1)]),
    quantity: [
      1,
      [Validators.required, Validators.min(1), Validators.max(10000), Validators.pattern(/^\d+$/)],
    ],
    maxQuantity: this.fb.control<number | null>(null, [
      Validators.min(1),
      Validators.max(10000),
      Validators.pattern(/^\d+$/),
    ]),
    fulfillmentMode: this.fb.nonNullable.control<ReverseFulfillmentMode>('SINGLE_SELLER'),
    requireMatchingSpecs: this.fb.nonNullable.control(false),
    currency: ['IDR', [Validators.required, Validators.minLength(3), Validators.maxLength(3)]],
  });
  private readonly requestFormValue = toSignal(this.requestForm.valueChanges, {
    initialValue: this.requestForm.value,
  });

  private resetCreateComposer(): void {
    this.requestSaved = false;
    this.requestFormSubmitted.set(false);
    this.createStep.set(1);
    this.scheduleSeen.set(false);
    this.selectedCategoryId.set('');
    this.address.set(null);
    this.addressEdited.set(false);
    this.destinationAddress.set(null);
    this.hasDestination.set(false);
    this.attributeValues.set({});
    this.requestForm.reset({
      categoryId: '',
      title: '',
      description: '',
      originLocation: '',
      destinationLocation: '',
      startAt: localDateTime(4, 9),
      endAt: localDateTime(4, 17),
      biddingEndAt: localDateTime(3, 9),
      maxBudget: null,
      quantity: 1,
      maxQuantity: null,
      fulfillmentMode: 'SINGLE_SELLER',
      requireMatchingSpecs: false,
      currency: this.bookingPolicy()?.defaultCurrency || 'IDR',
    });
    this.requestBaseline = this.requestFingerprint();
  }

  constructor() {
    effect(() => {
      if (this.createMode()) {
        untracked(() => {
          if (this.requestSaved) this.resetCreateComposer();
        });
      }
    });
    effect(() => {
      const detailId = this.detailMode() ? this.selectedRequestId() : null;
      const isLoading = this.loading();
      untracked(() => {
        if (!detailId || isLoading) return;
        if (this.requests().some((request) => request.id === detailId)) {
          this.fetchedDetailId = detailId;
          return;
        }
        if (this.fetchedDetailId === detailId) return;
        this.fetchedDetailId = detailId;
        this.detailSubscription?.unsubscribe();
        this.detailSubscription = this.api.getServiceRequest(detailId).subscribe({
          next: (request) => {
            if (!request || this.selectedRequestId() !== detailId) return;
            this.requests.update((current) =>
              current.some((item) => item.id === request.id) ? current : [...current, request],
            );
          },
          error: () => {},
        });
      });
    });
    effect(() => {
      this.requestFormValue();
      if (this.bookingPolicy() && this.createMode() && !this.requestSaved) {
        saveFormDraft(this.draftKey, {
          form: this.requestForm.getRawValue(),
          address: this.address(),
          destinationAddress: this.destinationAddress(),
          hasDestination: this.hasDestination(),
          attributes: this.attributeValues(),
        });
      }
    });
    effect(() => {
      const notification = this.realtime.latestNotification();
      if (notification && !this.createMode()) {
        untracked(() => {
          const auctions = this.auctions();
          if (
            notification.referenceType === 'BID' ||
            (notification.type === 'AUCTION_WINNER_SELECTED' &&
              ['REVERSE_AUCTION', 'ORDER_GROUP'].includes(notification.referenceType || '')) ||
            auctions.some(
              (auction) =>
                notification.referenceId === auction.id ||
                notification.referenceId === auction.order?.id ||
                auction.orderGroup?.orders?.some((order) => order?.id === notification.referenceId),
            )
          )
            this.refreshOffers();
        });
      }
    });
    effect(() => {
      const connected = this.realtime.connected();
      if (connected && !this.wasConnected) untracked(() => this.refreshOffers());
      this.wasConnected = connected;
    });
  }

  @HostListener('window:focus')
  refreshOffers(): void {
    if (this.createMode() || this.loading()) return;
    const revision = ++this.offerRefreshRevision;
    this.api
      .listMyAuctions({ auctionType: 'REVERSE' })
      .pipe(
        switchMap((result) =>
          this.loadBidMap(result.items).pipe(map((bids) => ({ result, bids }))),
        ),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: ({ result, bids }) => {
          if (revision !== this.offerRefreshRevision) return;
          this.auctions.set(result.items);
          this.bidsByAuction.set(bids);
        },
        error: () => {
          if (revision === this.offerRefreshRevision)
            this.notice.set('Penawaran belum dapat diperbarui. Coba muat ulang halaman.');
        },
      });
  }

  readonly auctionForm = this.fb.nonNullable.group({
    title: ['', [Validators.required, Validators.minLength(3), Validators.maxLength(180)]],
    description: ['', [Validators.maxLength(1000)]],
    startAt: ['', Validators.required],
    endAt: ['', Validators.required],
    startingPrice: [0, [Validators.required, Validators.min(1)]],
    currency: ['IDR', [Validators.required, Validators.minLength(3), Validators.maxLength(3)]],
  });

  readonly selectedCategory = computed(
    () => this.categories().find((category) => category.id === this.selectedCategoryId()) || null,
  );
  readonly selectedRequest = computed(
    () => this.requests().find((request) => request.id === this.selectedRequestId()) || null,
  );
  readonly selectedAuction = computed(() => this.auctionForRequest(this.selectedRequestId()));
  readonly selectedBids = computed(() => {
    const auctionId = this.selectedAuction()?.id;
    if (!auctionId) return [];

    return [...(this.bidsByAuction()[auctionId] || [])].sort((left, right) => {
      const statusRank = (status: Bid['status']) => {
        if (status === 'WINNING') return 0;
        if (status === 'ACTIVE') return 1;
        return 2;
      };
      return statusRank(left.status) - statusRank(right.status) || left.amount - right.amount;
    });
  });
  readonly activeSelectedBids = computed(() =>
    this.selectedBids().filter((bid) => bid.status === 'ACTIVE'),
  );
  readonly bestSelectedBid = computed(
    () => this.selectedBids().find((bid) => ['WINNING', 'ACTIVE'].includes(bid.status)) || null,
  );
  readonly selectedWinningBid = computed(
    () => this.selectedBids().find((bid) => bid.status === 'WINNING') || null,
  );
  readonly filteredRequests = computed(() => this.requests());
  readonly summary = computed(() => this.requestFacets());

  // Showcase: the requests that are collecting offers, pictured by a listing of their category.
  private readonly categoryPhotos = toSignal(inject(CatalogIndexService).categoryPhotos(), {
    initialValue: new Map<string, string>(),
  });
  readonly showcaseSlides = computed<ShowcaseSlide[]>(() =>
    this.requests()
      .filter((request) => this.auctionForRequest(request.id)?.status === 'OPEN')
      .slice(0, 5)
      .map((request) => {
        const offers = this.bidsForRequest(request.id).length;
        return {
          image:
            requestReferenceImages(request.metadata)[0]?.url ??
            this.categoryPhotos().get(request.categoryId ?? '') ??
            null,
          chip: [request.category?.name, request.originLocation?.split(',').slice(-1)[0]?.trim()]
            .filter(Boolean)
            .join(' · '),
          title: request.title,
          subtitle: offers > 0 ? `${offers} penawaran masuk` : 'Menunggu penawaran seller',
          link: ['/buyer/requests', request.id],
        };
      }),
  );
  readonly showcaseSide = computed<ShowcaseSide>(() => ({
    image: [...this.categoryPhotos().values()][0] ?? null,
    title: 'Butuh unit dengan jadwal Anda sendiri?',
    subtitle: 'Seller terverifikasi menawar, Anda yang memilih pemenangnya.',
    action: 'Buat kebutuhan',
    link: ['/buyer/requests/new'],
  }));
  readonly remainingRequestCount = computed(() =>
    Math.max(0, this.requestTotal() - this.requests().length),
  );

  ngOnInit(): void {
    this.api.getBookingPolicy().subscribe({
      next: (policy) => {
        this.bookingPolicy.set(policy);
        const saved = this.createMode() ? readFormDraft(this.draftKey) : null;
        if (saved) {
          this.requestForm.patchValue(
            draftFormValues(this.requestForm.getRawValue(), saved['form']),
          );
          this.selectedCategoryId.set(this.requestForm.controls.categoryId.value);
          this.address.set(draftAddress(saved['address']));
          this.destinationAddress.set(draftAddress(saved['destinationAddress']));
          this.hasDestination.set(saved['hasDestination'] === true);
          if (saved['attributes'] && typeof saved['attributes'] === 'object')
            this.attributeValues.set(saved['attributes'] as Record<string, unknown>);
          this.notice.set('Draf terakhir dipulihkan. Periksa kembali jadwal dan anggaran.');
        }
      },
      error: () =>
        this.notice.set(
          'Ketentuan verifikasi belum dapat dimuat dan akan diperiksa kembali saat disimpan.',
        ),
    });
    this.requestBaseline = this.requestFingerprint();
    this.loadWorkspace();
  }

  ngOnDestroy(): void {
    ++this.offerRefreshRevision;
    ++this.workspaceSequence;
    if (this.searchTimer) clearTimeout(this.searchTimer);
    this.workspaceSubscription?.unsubscribe();
    this.requestPageSubscription?.unsubscribe();
    this.detailSubscription?.unsubscribe();
  }

  loadWorkspace(): void {
    const sequence = ++this.workspaceSequence;
    this.workspaceSubscription?.unsubscribe();
    this.requestPageSubscription?.unsubscribe();
    this.loading.set(true);
    this.loadFailed.set(false);
    this.requestPage.set(1);
    this.requestTotal.set(0);
    this.clearFeedback();

    const detailRequestId = this.detailMode() ? this.selectedRequestId() : null;
    this.workspaceSubscription = forkJoin({
      requests: this.api.listMyRequestWorkspace(this.toWorkspaceFilters(1)),
      auctions: this.api.listMyAuctions({ auctionType: 'REVERSE' }),
      categories: this.api.listCategories(),
      detailRequest: detailRequestId ? this.api.getServiceRequest(detailRequestId) : of(null),
    })
      .pipe(
        switchMap((result) =>
          this.loadBidMap(result.auctions.items).pipe(
            map((bidsByAuction) => ({ ...result, bidsByAuction })),
          ),
        ),
        finalize(() => {
          if (sequence === this.workspaceSequence) this.loading.set(false);
        }),
      )
      .subscribe({
        next: ({ requests, auctions, categories, detailRequest, bidsByAuction }) => {
          if (sequence !== this.workspaceSequence) return;
          this.applyRequestPage(requests, false);
          if (detailRequest && !requests.items.some((request) => request.id === detailRequest.id)) {
            this.requests.update((current) => [...current, detailRequest]);
          }
          this.auctions.set(auctions.items);
          this.categories.set(categories.items.filter((category) => category.status === 'ACTIVE'));
          this.bidsByAuction.set(bidsByAuction);
        },
        error: (error) => {
          if (sequence !== this.workspaceSequence) return;
          this.requests.set([]);
          this.requestTotal.set(0);
          this.requestFacets.set({
            all: 0,
            active: 0,
            drafts: 0,
            bidding: 0,
            selected: 0,
            completed: 0,
          });
          this.auctions.set([]);
          this.categories.set([]);
          this.bidsByAuction.set({});
          this.loadFailed.set(true);
          this.error.set(this.errorMessage(error, 'Kebutuhan dan penawaran belum dapat dimuat.'));
        },
      });
  }

  updateQuery(event: Event): void {
    this.query.set((event.target as HTMLInputElement).value);
    if (this.searchTimer) clearTimeout(this.searchTimer);
    this.searchTimer = setTimeout(() => this.loadRequestPage(1), 300);
  }

  setStatusFilter(filter: RequestFilter): void {
    if (this.statusFilter() === filter) return;
    this.statusFilter.set(filter);
    this.loadRequestPage(1);
  }

  updateCategoryFilter(event: Event): void {
    this.categoryFilter.set((event.target as HTMLSelectElement).value);
    this.loadRequestPage(1);
  }

  updateSortMode(event: Event): void {
    this.sortMode.set((event.target as HTMLSelectElement).value as RequestSort);
    this.loadRequestPage(1);
  }

  showMoreRequests(): void {
    if (this.loadingMore() || this.remainingRequestCount() === 0) return;
    this.loadRequestPage(this.requestPage() + 1, true);
  }

  openRequestForm(): void {
    this.requestSaved = false;
    this.scheduleSeen.set(false);
    this.address.set(null);
    this.addressDraft.set(null);
    this.addressEdited.set(false);
    this.hasDestination.set(false);
    this.destinationAddress.set(null);
    this.destinationAddressDraft.set(null);
    this.requestForm.reset({
      categoryId: '',
      title: '',
      description: '',
      originLocation: '',
      destinationLocation: '',
      startAt: localDateTime(4, 9),
      endAt: localDateTime(4, 17),
      maxBudget: null,
      quantity: 1,
      maxQuantity: null,
      fulfillmentMode: 'SINGLE_SELLER',
      requireMatchingSpecs: false,
      currency: 'IDR',
    });
    this.selectedCategoryId.set('');
    this.attributeValues.set({});
    this.createStep.set(1);
    this.requestFormSubmitted.set(false);
    this.requestBaseline = this.requestFingerprint();
    this.clearFeedback();
    void this.router.navigate(['/buyer/requests', 'new']);
  }

  chooseCategory(event: Event): void {
    const categoryId = (event.target as HTMLSelectElement).value;
    this.requestForm.controls.categoryId.setValue(categoryId);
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
    if (!this.requestFormSubmitted() || !attribute.isRequired) return false;
    const value = this.attributeValue(attribute.id);
    return value === undefined || value === null || value === '';
  }

  goToCreateStep(step: 1 | 2 | 3): void {
    if (step < this.createStep()) {
      this.createStep.set(step);
      return;
    }

    if (
      (step === 2 && !this.serviceDetailsValid()) ||
      (step === 3 && (!this.serviceDetailsValid() || !this.scheduleBudgetValid()))
    ) {
      focusFormError(this.host.nativeElement);
      return;
    }

    // The schedule is only the Buyer's once they have seen step 2.
    this.scheduleSeen.set(true);
    this.error.set(null);
    this.createStep.set(step);
  }

  nextCreateStep(): void {
    if (this.createStep() === 1) this.goToCreateStep(2);
    else if (this.createStep() === 2) this.goToCreateStep(3);
  }

  previousCreateStep(): void {
    if (this.createStep() === 3) this.createStep.set(2);
    else if (this.createStep() === 2) this.createStep.set(1);
  }

  createRequest(publish = false): void {
    if (this.action() || this.requestSaved) return;
    this.requestFormSubmitted.set(true);
    this.requestForm.markAllAsTouched();
    const category = this.selectedCategory();
    if (!this.serviceDetailsValid()) {
      this.error.set('Periksa kembali isian layanan sebelum menyimpan permintaan.');
      this.createStep.set(1);
      focusFormError(this.host.nativeElement);
      return;
    }
    if (!this.requestLocationsValid()) {
      this.createStep.set(2);
      focusFormError(this.host.nativeElement);
      return;
    }
    if (!this.scheduleBudgetValid()) {
      this.createStep.set(2);
      focusFormError(this.host.nativeElement);
      return;
    }

    if (this.requestForm.invalid || !category || !this.dynamicAttributesValid(category)) {
      this.error.set('Periksa kembali isian wajib sebelum menyimpan permintaan.');
      focusFormError(this.host.nativeElement);
      return;
    }

    const value = this.requestForm.getRawValue();
    const startAt = parseWibDateTime(value.startAt);
    const endAt = parseWibDateTime(value.endAt);
    const biddingEnd = parseWibDateTime(value.biddingEndAt);
    if (publish && !this.biddingDeadlineValid(startAt)) {
      this.createStep.set(2);
      focusFormError(this.host.nativeElement);
      return;
    }

    if (startAt.getTime() <= Date.now()) {
      this.error.set('Jadwal layanan harus dimulai di masa mendatang.');
      this.createStep.set(2);
      focusFormError(this.host.nativeElement);
      return;
    }

    if (endAt <= startAt) {
      this.error.set('Waktu layanan selesai harus setelah waktu mulai.');
      this.createStep.set(2);
      focusFormError(this.host.nativeElement);
      return;
    }

    let requestedAttributeValues: CreateServiceRequestPayload['requestedAttributeValues'];
    try {
      requestedAttributeValues = this.activeCategoryAttributes(category)
        .filter((attribute) => this.attributeValue(attribute.id) !== undefined)
        .map((attribute) => ({
          categoryAttributeId: attribute.id,
          value: this.normalizedAttributeValue(attribute, this.attributeValue(attribute.id)),
        }));
    } catch {
      this.error.set('Nilai spesifikasi tambahan belum menggunakan format yang valid.');
      return;
    }

    this.action.set('CREATE_REQUEST');
    this.clearFeedback();
    let createdRequest: ServiceRequest | null = null;
    this.api
      .createServiceRequest({
        categoryId: category.id,
        requestType: 'OTHER',
        title: value.title.trim(),
        description: value.description.trim(),
        originLocation: value.originLocation.trim() || undefined,
        address: this.address() || undefined,
        destinationLocation: value.destinationLocation.trim() || undefined,
        destinationAddress: this.hasDestination()
          ? this.destinationAddress() || undefined
          : undefined,
        startAt: startAt.toISOString(),
        endAt: endAt.toISOString(),
        maxBudget: value.maxBudget ?? 0,
        quantity: value.quantity,
        maxQuantity:
          value.maxQuantity && value.maxQuantity > value.quantity ? value.maxQuantity : null,
        // One unit cannot be split, so a single-unit need always goes to one Seller.
        fulfillmentMode: value.quantity > 1 ? value.fulfillmentMode : 'SINGLE_SELLER',
        ...(value.requireMatchingSpecs ? { requireMatchingSpecs: true } : {}),
        currency: value.currency.toUpperCase(),
        status: publish ? 'OPEN' : 'DRAFT',
        requestedAttributeValues,
      })
      .pipe(
        tap((request) => {
          createdRequest = request;
          this.requestSaved = true;
          clearFormDraft(this.draftKey);
          this.requests.update((items) => [request, ...items]);
        }),
        switchMap((request) =>
          publish
            ? this.api
                .createAuction({
                  serviceRequestId: request.id,
                  title: request.title,
                  description: request.description || undefined,
                  auctionType: 'REVERSE',
                  startAt: new Date().toISOString(),
                  endAt: biddingEnd.toISOString(),
                  startingPrice: value.maxBudget ?? 0,
                  currency: value.currency.toUpperCase(),
                })
                .pipe(
                  tap((auction) => this.auctions.update((items) => [auction, ...items])),
                  switchMap((auction) => this.api.publishAuction(auction.id)),
                  tap((auction) => this.replaceAuction(auction)),
                  map(() => request),
                )
            : of(request),
        ),
        finalize(() => this.action.set(null)),
      )
      .subscribe({
        next: (request) => {
          clearFormDraft(this.draftKey);
          this.requestSaved = true;
          this.statusFilter.set('ALL');
          this.toast.success(
            publish
              ? 'Permintaan sudah diterbitkan dan siap menerima penawaran Seller.'
              : 'Draf permintaan berhasil dibuat. Periksa detailnya sebelum dibuka ke seller.',
          );
          void this.router.navigate(['/buyer/requests', request.id]);
        },
        error: (error) => {
          this.error.set(this.errorMessage(error, 'Permintaan belum berhasil disimpan.'));
          if (createdRequest) {
            this.toast.info(
              'Kebutuhan sudah tersimpan, tetapi lelang belum terbit. Lanjutkan dari detail kebutuhan ini; tidak perlu membuat ulang.',
            );
            void this.router.navigate(['/buyer/requests', createdRequest.id]);
          } else {
            focusFormError(this.host.nativeElement);
          }
        },
      });
  }

  openRequest(request: ServiceRequest): void {
    if (request.status !== 'DRAFT' || this.action()) return;

    this.action.set(`OPEN_REQUEST:${request.id}`);
    this.clearFeedback();
    this.api
      .openServiceRequest(request.id)
      .pipe(finalize(() => this.action.set(null)))
      .subscribe({
        next: (updated) => {
          this.replaceRequest(updated);
          this.notice.set('Kebutuhan sudah dibuka. Seller kini dapat melihat spesifikasinya.');
        },
        error: (error) => this.error.set(this.errorMessage(error, 'Kebutuhan belum dapat dibuka.')),
      });
  }

  openAuctionForm(): void {
    const request = this.selectedRequest();
    const existingAuction = this.selectedAuction();
    if (
      !request ||
      request.status !== 'OPEN' ||
      (existingAuction && existingAuction.status !== 'CANCELLED')
    ) {
      return;
    }

    const serviceStart = new Date(request.startAt).getTime();
    const auctionStart = new Date();
    const preferredEnd = Math.min(
      Date.now() + 48 * 3_600_000,
      Date.now() + (serviceStart - Date.now()) / 2,
    );
    const auctionEnd = new Date(Math.floor(preferredEnd / 60000) * 60000);

    if (auctionEnd.getTime() <= Date.now()) {
      this.error.set('Jadwal layanan terlalu dekat untuk membuka periode penawaran baru.');
      return;
    }

    this.auctionForm.reset({
      title: `Lelang balik - ${request.title}`.slice(0, 180),
      description: request.description || '',
      startAt: toLocalDateTime(auctionStart),
      endAt: toLocalDateTime(auctionEnd),
      startingPrice: request.maxBudget || 0,
      currency: request.currency,
    });
    this.auctionFormSubmitted.set(false);
    this.clearFeedback();
    this.showAuctionDialog.set(true);
  }

  closeAuctionForm(): void {
    if (this.action() !== 'CREATE_AUCTION') this.showAuctionDialog.set(false);
  }

  createAuction(): void {
    this.auctionFormSubmitted.set(true);
    this.auctionForm.markAllAsTouched();

    const request = this.selectedRequest();
    if (!request || this.auctionForm.invalid || this.action()) return;

    const value = this.auctionForm.getRawValue();
    const startAt = parseWibDateTime(value.startAt);
    const endAt = parseWibDateTime(value.endAt);
    const serviceStart = new Date(request.startAt);

    if (endAt <= startAt) {
      this.error.set('Periode penawaran selesai harus setelah waktu mulai.');
      return;
    }

    if (endAt.getTime() <= Date.now()) {
      this.error.set('Periode penawaran harus berakhir di masa mendatang.');
      return;
    }

    if (endAt > serviceStart) {
      this.error.set('Periode penawaran harus selesai sebelum jadwal layanan dimulai.');
      return;
    }

    this.action.set('CREATE_AUCTION');
    this.clearFeedback();
    this.api
      .createAuction({
        serviceRequestId: request.id,
        title: value.title.trim(),
        description: value.description.trim() || undefined,
        auctionType: 'REVERSE',
        startAt: startAt.toISOString(),
        endAt: endAt.toISOString(),
        startingPrice: value.startingPrice,
        currency: value.currency.toUpperCase(),
      })
      .pipe(finalize(() => this.action.set(null)))
      .subscribe({
        next: (auction) => {
          this.auctions.update((auctions) => [auction, ...auctions]);
          this.bidsByAuction.update((map) => ({ ...map, [auction.id]: [] }));
          this.showAuctionDialog.set(false);
          this.notice.set(
            'Draf lelang balik berhasil dibuat. Terbitkan saat periode penawaran sudah benar.',
          );
        },
        error: (error) =>
          this.error.set(this.errorMessage(error, 'Draf lelang belum berhasil dibuat.')),
      });
  }

  publishAuction(auction: Auction): void {
    if (auction.status !== 'DRAFT' || this.action()) return;

    this.action.set(`PUBLISH_AUCTION:${auction.id}`);
    this.clearFeedback();
    this.api
      .publishAuction(auction.id)
      .pipe(finalize(() => this.action.set(null)))
      .subscribe({
        next: (updated) => {
          this.replaceAuction(updated);
          if (updated.serviceRequest) this.replaceRequest(updated.serviceRequest);
          else this.patchRequestStatus(updated.serviceRequestId, 'ON_AUCTION');
          this.notice.set(
            updated.status === 'OPEN'
              ? 'Lelang balik sudah terbuka dan menerima penawaran seller.'
              : 'Lelang balik sudah dijadwalkan.',
          );
        },
        error: (error) =>
          this.error.set(this.errorMessage(error, 'Lelang belum dapat diterbitkan.')),
      });
  }

  requestWinnerSelection(bidId: string): void {
    this.winnerConfirmationId.set(bidId);
    this.clearFeedback();
  }

  cancelWinnerSelection(): void {
    if (this.action()) return;
    this.winnerConfirmationId.set(null);
  }

  selectWinner(bid: Bid): void {
    const auction = this.selectedAuction();
    if (!auction || bid.status !== 'ACTIVE' || !this.canSelectWinner(auction) || this.action())
      return;

    this.action.set(`SELECT_WINNER:${bid.id}`);
    this.clearFeedback();
    this.api
      .selectAuctionWinner(auction.id, bid.id)
      .pipe(finalize(() => this.action.set(null)))
      .subscribe({
        next: (updated) => {
          this.replaceAuction(updated);
          if (updated.serviceRequest) this.replaceRequest(updated.serviceRequest);
          else this.patchRequestStatus(updated.serviceRequestId, 'CLOSED');
          this.bidsByAuction.update((map) => ({
            ...map,
            [auction.id]: (map[auction.id] || []).map((item) => ({
              ...item,
              status:
                item.id === bid.id
                  ? 'WINNING'
                  : item.status === 'ACTIVE'
                    ? 'REJECTED'
                    : item.status,
            })),
          }));
          this.winnerConfirmationId.set(null);
          this.notice.set('Seller terpilih. Pesanan baru sudah dibuat dan menunggu pembayaran.');
        },
        error: (error) => this.error.set(this.errorMessage(error, 'Pemenang belum dapat dipilih.')),
      });
  }

  requestCancelRequest(requestId: string): void {
    this.cancelRequestConfirmationId.set(requestId);
    this.clearFeedback();
  }

  cancelRequest(request: ServiceRequest): void {
    if (!['DRAFT', 'OPEN'].includes(request.status) || this.action()) return;

    this.action.set(`CANCEL_REQUEST:${request.id}`);
    this.clearFeedback();
    this.api
      .cancelServiceRequest(request.id)
      .pipe(finalize(() => this.action.set(null)))
      .subscribe({
        next: (updated) => {
          this.replaceRequest(updated);
          this.cancelRequestConfirmationId.set(null);
          this.notice.set('Kebutuhan telah dibatalkan.');
        },
        error: (error) =>
          this.error.set(this.errorMessage(error, 'Kebutuhan belum dapat dibatalkan.')),
      });
  }

  requestCancelAuction(auctionId: string): void {
    this.cancelAuctionConfirmationId.set(auctionId);
    this.clearFeedback();
  }

  cancelAuction(auction: Auction): void {
    if (!['DRAFT', 'SCHEDULED', 'OPEN'].includes(auction.status) || this.action()) return;

    this.action.set(`CANCEL_AUCTION:${auction.id}`);
    this.clearFeedback();
    this.api
      .cancelAuction(auction.id)
      .pipe(finalize(() => this.action.set(null)))
      .subscribe({
        next: (updated) => {
          this.replaceAuction(updated);
          if (updated.serviceRequest) this.replaceRequest(updated.serviceRequest);
          else this.patchRequestStatus(updated.serviceRequestId, 'OPEN');
          this.cancelAuctionConfirmationId.set(null);
          this.notice.set('Lelang dibatalkan. Kebutuhan dapat dijadwalkan ulang.');
        },
        error: (error) =>
          this.error.set(this.errorMessage(error, 'Lelang belum dapat dibatalkan.')),
      });
  }

  auctionForRequest(requestId: string | null): Auction | null {
    if (!requestId) return null;

    const priority: Record<Auction['status'], number> = {
      DRAFT: 0,
      SCHEDULED: 0,
      OPEN: 0,
      CLOSED: 1,
      CANCELLED: 2,
    };
    return (
      this.auctions()
        .filter((auction) => auction.serviceRequestId === requestId)
        .sort(
          (left, right) =>
            priority[left.status] - priority[right.status] ||
            new Date(right.createdAt || 0).getTime() - new Date(left.createdAt || 0).getTime(),
        )[0] || null
    );
  }

  bidsForRequest(requestId: string): Bid[] {
    const auction = this.auctionForRequest(requestId);
    return auction ? this.bidsByAuction()[auction.id] || [] : [];
  }

  readonly bidStatusLabel = bidStatusLabel;

  readonly orderStatusLabel = orderStatusLabel;

  // Shown in the comparison list so the Buyer sees deviations before opening a bid.
  specDifferences(bid: Bid): string[] {
    return (bid.offerSnapshot?.attributes ?? [])
      .filter((attribute) => attribute.needsReview)
      .map((attribute) => attribute.label);
  }

  readonly offeredValue = offeredValue;

  readonly requestStatusLabel = requestStatusLabel;

  readonly auctionStatusLabel = auctionStatusLabel;

  readonly attributeDisplay = attributeDisplay;

  canSelectWinner(auction: Auction): boolean {
    return auction.status === 'OPEN' && new Date(auction.startAt).getTime() <= Date.now();
  }

  bidScheduleFuture(bid: Bid, request: ServiceRequest): boolean {
    return Date.parse(bid.offeredStartAt || request.startAt) > Date.now();
  }

  readonly workflowStage = workflowStage;

  readonly quantityRangeLabel = quantityRangeLabel;

  quantityRangeValid(): boolean {
    const { quantity, maxQuantity } = this.requestForm.controls;
    return (
      quantity.valid &&
      maxQuantity.valid &&
      (maxQuantity.value === null || maxQuantity.value >= quantity.value)
    );
  }

  scheduleStarted(request: ServiceRequest): boolean {
    return new Date(request.startAt).getTime() <= Date.now();
  }

  savingsFromBudget(bid: Bid, request: ServiceRequest): number | null {
    if (!request.maxBudget) return null;
    return request.maxBudget - bid.amount;
  }

  selectedWinnerCandidate(): Bid | null {
    const bidId = this.winnerConfirmationId();
    return bidId ? this.selectedBids().find((bid) => bid.id === bidId) || null : null;
  }

  draftAttributeSummary(): Array<{ label: string; value: string }> {
    const category = this.selectedCategory();
    if (!category) return [];

    return this.requestInputAttributes(category)
      .filter((attribute) => this.attributeValue(attribute.id) !== undefined)
      .map((attribute) => ({
        label: attribute.label,
        value: this.attributeDisplay({
          value: this.attributeValue(attribute.id),
        } as RequestedAttributeValue),
      }));
  }

  private loadRequestPage(page: number, append = false): void {
    const sequence = ++this.workspaceSequence;
    this.requestPageSubscription?.unsubscribe();
    if (append) this.loadingMore.set(true);
    else this.loading.set(true);
    this.loadMoreFailed.set(false);
    this.error.set(null);

    this.requestPageSubscription = this.api
      .listMyRequestWorkspace(this.toWorkspaceFilters(page))
      .pipe(
        finalize(() => {
          if (sequence !== this.workspaceSequence) return;
          if (append) this.loadingMore.set(false);
          else this.loading.set(false);
        }),
      )
      .subscribe({
        next: (result) => {
          if (sequence !== this.workspaceSequence) return;
          this.applyRequestPage(result, append);
        },
        error: (error) => {
          if (sequence !== this.workspaceSequence) return;
          if (append) this.loadMoreFailed.set(true);
          this.error.set(this.errorMessage(error, 'Daftar kebutuhan belum dapat diperbarui.'));
        },
      });
  }

  private toWorkspaceFilters(page: number): BuyerRequestWorkspaceFilters {
    const filters: BuyerRequestWorkspaceFilters = {
      statusGroup: this.statusFilter(),
      sort: this.sortMode(),
      page,
      limit: this.pageSize,
    };
    const query = this.query().trim();
    if (query) filters.query = query;
    if (this.categoryFilter() !== 'ALL') filters.categoryId = this.categoryFilter();
    return filters;
  }

  private applyRequestPage(result: BuyerRequestWorkspacePage, append: boolean): void {
    this.requests.update((current) => (append ? [...current, ...result.items] : result.items));
    this.requestPage.set(result.meta.page);
    this.requestTotal.set(result.meta.total);
    this.requestFacets.set(result.facets);
  }

  private loadBidMap(auctions: Auction[]): Observable<Record<string, Bid[]>> {
    if (auctions.length === 0) return of({});

    return forkJoin(
      auctions.map((auction) =>
        this.api.listAllAuctionBids(auction.id).pipe(map((bids) => [auction.id, bids] as const)),
      ),
    ).pipe(map((entries) => Object.fromEntries(entries)));
  }

  private dynamicAttributesValid(
    category: Category,
    attributes = this.activeCategoryAttributes(category),
  ): boolean {
    return attributes.every((attribute) => {
      if (!attribute.isRequired) return true;
      const value = this.attributeValue(attribute.id);
      return value !== undefined && value !== null && value !== '';
    });
  }

  private serviceDetailsValid(): boolean {
    this.requestFormSubmitted.set(true);
    const category = this.selectedCategory();
    const controls = this.requestForm.controls;
    controls.categoryId.markAsTouched();
    controls.title.markAsTouched();
    controls.description.markAsTouched();
    controls.quantity.markAsTouched();
    controls.maxQuantity.markAsTouched();
    return Boolean(
      category &&
      controls.categoryId.valid &&
      controls.title.valid &&
      controls.description.valid &&
      this.quantityRangeValid() &&
      // The primary location attribute is answered by the address in step 2.
      this.dynamicAttributesValid(category, this.requestInputAttributes(category)),
    );
  }

  private requestLocationsValid(): boolean {
    if (this.hasDestination() && !this.destinationAddress()) {
      this.error.set('Lengkapi wilayah dan alamat lokasi tujuan.');
      return false;
    }
    const category = this.selectedCategory();
    if (
      !this.address() &&
      (this.addressEdited() ||
        (category &&
          this.activeCategoryAttributes(category).some(
            (attribute) => attribute.isRequired && isPrimaryLocationAttribute(category, attribute),
          )))
    ) {
      this.error.set('Lengkapi lokasi pelaksanaan dari provinsi hingga alamat jalan.');
      return false;
    }
    return true;
  }

  private scheduleBudgetValid(): boolean {
    this.requestFormSubmitted.set(true);
    if (!this.requestLocationsValid()) return false;
    const controls = this.requestForm.controls;
    controls.startAt.markAsTouched();
    controls.endAt.markAsTouched();
    controls.biddingEndAt.markAsTouched();
    controls.maxBudget.markAsTouched();
    controls.currency.markAsTouched();

    if (
      controls.startAt.invalid ||
      controls.endAt.invalid ||
      controls.biddingEndAt.invalid ||
      controls.maxBudget.invalid ||
      controls.currency.invalid
    ) {
      return false;
    }

    const startAt = parseWibDateTime(controls.startAt.value);
    const endAt = parseWibDateTime(controls.endAt.value);
    if (!Number.isFinite(+startAt) || !Number.isFinite(+endAt)) {
      this.error.set('Isi tanggal dan waktu layanan yang sah.');
      return false;
    }
    if (startAt.getTime() <= Date.now()) {
      this.error.set('Jadwal layanan harus dimulai di masa mendatang.');
      return false;
    }
    if (endAt <= startAt) {
      this.error.set('Waktu layanan selesai harus setelah waktu mulai.');
      return false;
    }

    if (!this.biddingDeadlineValid(startAt)) return false;

    this.error.set(null);
    return true;
  }

  private biddingDeadlineValid(startAt: Date): boolean {
    const deadline = parseWibDateTime(this.requestForm.controls.biddingEndAt.value);
    if (!Number.isFinite(+deadline) || +deadline <= Date.now() || +deadline >= +startAt) {
      this.error.set('Batas penawaran harus setelah sekarang dan sebelum layanan dimulai.');
      return false;
    }
    return true;
  }

  private normalizedAttributeValue(attribute: CategoryAttribute, value: unknown): unknown {
    if (attribute.attributeType?.valueType === 'JSON' && typeof value === 'string')
      return JSON.parse(value);
    return value;
  }

  private replaceRequest(updated: ServiceRequest): void {
    this.requests.update((requests) =>
      requests.map((request) => (request.id === updated.id ? updated : request)),
    );
  }

  private patchRequestStatus(
    requestId: string | null | undefined,
    status: ServiceRequestStatus,
  ): void {
    if (!requestId) return;
    this.requests.update((requests) =>
      requests.map((request) => (request.id === requestId ? { ...request, status } : request)),
    );
  }

  private replaceAuction(updated: Auction): void {
    this.auctions.update((auctions) =>
      auctions.map((auction) => (auction.id === updated.id ? updated : auction)),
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
