import { DatePipe } from '@angular/common';
import { requestReferenceImages } from '../../core/request-reference-images';
import { Component, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { CatalogIndexService } from '../../core/catalog-index.service';
import { Showcase, ShowcaseSide, ShowcaseSlide } from '../../shared/showcase/showcase';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { AppIcon } from '../../shared/icon/icon';
import { Observable, finalize, forkJoin, map, of, switchMap } from 'rxjs';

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
  Category,
  CategoryAttribute,
  OrderStatus,
  RequestedAttributeValue,
  ReverseFulfillmentMode,
  ServiceRequest,
  ServiceRequestStatus,
} from '../../core/models';
import { activeCategoryAttributes as selectActiveCategoryAttributes } from '../../core/category-attributes';
import {
  attributeOptionLabel,
  locationAttributeFallback,
  isPrimaryLocationAttribute,
} from '../../core/category-attributes';
import { BuyerRequestCard } from './buyer-request-card/buyer-request-card';
import { AddressPicker } from '../../shared/address-picker/address-picker';
import { DateTimeField } from '../../shared/date-time-field/date-time-field';
import { RegionAddress, regionAddressLabel } from '../../core/region-address';
import { serviceDurationLabel } from '../../core/service-pricing';
import { quantityRangeLabel } from '../../core/rental-capacity';
import { BookingRangePipe } from '../../shared/booking-range.pipe';
import {
  nextWibMinute,
  parseWibDateTime,
  shiftWibMinute,
  wibDateTime,
} from '../../core/wib-date-time';

import { MoneyPipe } from '../../shared/money.pipe';
import { MoneyInputDirective } from '../../shared/money-input.directive';
import { LoadMore } from '../../shared/load-more/load-more';
import { Spinner } from '../../shared/spinner/spinner';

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
    Showcase,
    Spinner,
    LoadMore,
    AppIcon,
    MoneyPipe,
    MoneyInputDirective,
    AddressPicker,
    BookingRangePipe,
    DateTimeField,
    DatePipe,

    ReactiveFormsModule,
    RouterLink,
    BuyerRequestCard,
  ],
  templateUrl: './buyer-requests-page.html',
  styleUrls: [
    './buyer-requests-page.scss',
    './buyer-requests-mobile.scss',
    './buyer-requests-create.scss',
    './buyer-requests-dialogs.scss',
  ],
})
export class BuyerRequestsPage implements OnInit, OnDestroy {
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
  readonly addressEdited = signal(false);
  readonly hasDestination = signal(false);
  setAddress(address: RegionAddress | null): void {
    this.addressEdited.set(true);
    this.address.set(address);
    this.requestForm.controls.originLocation.setValue(address ? regionAddressLabel(address) : '');
  }
  toggleDestination(event: Event): void {
    const enabled = (event.target as HTMLInputElement).checked;
    this.hasDestination.set(enabled);
    if (!enabled) this.requestForm.controls.destinationLocation.setValue('');
  }
  readonly pageSize = 6;
  private readonly fb = inject(FormBuilder);
  private readonly api = inject(MarketApiService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private searchTimer: ReturnType<typeof setTimeout> | null = null;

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
    maxBudget: [0, [Validators.required, Validators.min(1)]],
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
    currency: ['IDR', [Validators.required, Validators.minLength(3), Validators.maxLength(3)]],
  });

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
    action: 'Buat permintaan',
    link: ['/buyer/requests/new'],
  }));
  readonly remainingRequestCount = computed(() =>
    Math.max(0, this.requestTotal() - this.requests().length),
  );

  ngOnInit(): void {
    this.loadWorkspace();
  }

  ngOnDestroy(): void {
    if (this.searchTimer) clearTimeout(this.searchTimer);
  }

  loadWorkspace(): void {
    this.loading.set(true);
    this.loadFailed.set(false);
    this.requestPage.set(1);
    this.requestTotal.set(0);
    this.clearFeedback();

    const detailRequestId = this.detailMode() ? this.selectedRequestId() : null;
    forkJoin({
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
        finalize(() => this.loading.set(false)),
      )
      .subscribe({
        next: ({ requests, auctions, categories, detailRequest, bidsByAuction }) => {
          this.applyRequestPage(requests, false);
          if (detailRequest && !requests.items.some((request) => request.id === detailRequest.id)) {
            this.requests.update((current) => [...current, detailRequest]);
          }
          this.auctions.set(auctions.items);
          this.categories.set(categories.items.filter((category) => category.status === 'ACTIVE'));
          this.bidsByAuction.set(bidsByAuction);
        },
        error: (error) => {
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
    this.scheduleSeen.set(false);
    this.address.set(null);
    this.addressEdited.set(false);
    this.hasDestination.set(false);
    this.requestForm.reset({
      categoryId: '',
      title: '',
      description: '',
      originLocation: '',
      destinationLocation: '',
      startAt: localDateTime(4, 9),
      endAt: localDateTime(4, 17),
      maxBudget: 0,
      quantity: 1,
      maxQuantity: null,
      fulfillmentMode: 'SINGLE_SELLER',
      currency: 'IDR',
    });
    this.selectedCategoryId.set('');
    this.attributeValues.set({});
    this.createStep.set(1);
    this.requestFormSubmitted.set(false);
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

    if (step === 2 && !this.serviceDetailsValid()) return;
    if (step === 3 && (!this.serviceDetailsValid() || !this.scheduleBudgetValid())) return;

    // The schedule is only the Buyer's once they have seen step 2.
    this.scheduleSeen.set(true);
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

  createRequest(): void {
    this.requestFormSubmitted.set(true);
    this.requestForm.markAllAsTouched();
    if (this.addressEdited() && !this.address()) {
      this.error.set('Lengkapi wilayah dan alamat jalan sebelum menyimpan kebutuhan.');
      return;
    }

    const category = this.selectedCategory();
    if (this.requestForm.invalid || !category || !this.dynamicAttributesValid(category)) return;

    const value = this.requestForm.getRawValue();
    const startAt = parseWibDateTime(value.startAt);
    const endAt = parseWibDateTime(value.endAt);

    if (startAt.getTime() <= Date.now()) {
      this.error.set('Jadwal layanan harus dimulai di masa mendatang.');
      return;
    }

    if (endAt <= startAt) {
      this.error.set('Waktu layanan selesai harus setelah waktu mulai.');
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
      this.error.set('Nilai atribut JSON belum menggunakan format yang valid.');
      return;
    }

    this.action.set('CREATE_REQUEST');
    this.clearFeedback();
    this.api
      .createServiceRequest({
        categoryId: category.id,
        requestType: 'OTHER',
        title: value.title.trim(),
        description: value.description.trim(),
        originLocation: value.originLocation.trim() || undefined,
        address: this.address() || undefined,
        destinationLocation: value.destinationLocation.trim() || undefined,
        startAt: startAt.toISOString(),
        endAt: endAt.toISOString(),
        maxBudget: value.maxBudget,
        quantity: value.quantity,
        maxQuantity:
          value.maxQuantity && value.maxQuantity > value.quantity ? value.maxQuantity : null,
        // One unit cannot be split, so a single-unit need always goes to one Seller.
        fulfillmentMode: value.quantity > 1 ? value.fulfillmentMode : 'SINGLE_SELLER',
        currency: value.currency.toUpperCase(),
        status: 'DRAFT',
        requestedAttributeValues,
      })
      .pipe(finalize(() => this.action.set(null)))
      .subscribe({
        next: (request) => {
          this.requests.update((requests) => [request, ...requests]);
          this.statusFilter.set('ALL');
          this.notice.set(
            'Draft kebutuhan berhasil dibuat. Periksa detailnya sebelum dibuka ke seller.',
          );
          void this.router.navigate(['/buyer/requests', request.id]);
        },
        error: (error) =>
          this.error.set(this.errorMessage(error, 'Draft kebutuhan belum berhasil dibuat.')),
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
            'Draft lelang balik berhasil dibuat. Terbitkan saat periode penawaran sudah benar.',
          );
        },
        error: (error) =>
          this.error.set(this.errorMessage(error, 'Draft lelang belum berhasil dibuat.')),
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

  bidStatusLabel(status: Bid['status']): string {
    const labels: Record<Bid['status'], string> = {
      ACTIVE: 'Aktif',
      WITHDRAWN: 'Ditarik',
      WINNING: 'Terpilih',
      REJECTED: 'Tidak dipilih',
    };
    return labels[status];
  }

  orderStatusLabel(status: OrderStatus): string {
    const labels: Record<OrderStatus, string> = {
      PENDING_PAYMENT: 'Menunggu pembayaran',
      CONFIRMED: 'Pesanan dikonfirmasi',
      COMPLETED: 'Pesanan selesai',
      CANCELLED: 'Pesanan dibatalkan',
    };
    return labels[status];
  }

  // Shown in the comparison list so the Buyer sees deviations before opening a bid.
  specDifferences(bid: Bid): string[] {
    return (bid.offerSnapshot?.attributes ?? [])
      .filter((attribute) => attribute.needsReview)
      .map((attribute) => attribute.label);
  }

  offeredValue(value: unknown, options?: unknown): string {
    if (value === null || value === undefined) return 'Belum dicantumkan';
    if (typeof value === 'boolean') return value ? 'Ya' : 'Tidak';
    return attributeOptionLabel(String(value), options);
  }

  requestStatusLabel(status: ServiceRequestStatus): string {
    const labels: Record<ServiceRequestStatus, string> = {
      DRAFT: 'Draft',
      OPEN: 'Terbuka',
      ON_AUCTION: 'Dalam lelang',
      CLOSED: 'Penawaran ditutup',
      CANCELLED: 'Dibatalkan',
    };
    return labels[status];
  }

  auctionStatusLabel(auction: Auction): string {
    const labels: Record<Auction['status'], string> = {
      DRAFT: 'Draft',
      SCHEDULED: 'Terjadwal',
      OPEN: 'Menerima penawaran',
      CLOSED: 'Ditutup',
      CANCELLED: 'Dibatalkan',
    };

    if (auction.status === 'OPEN' && new Date(auction.endAt).getTime() <= Date.now()) {
      return 'Menunggu pemenang';
    }

    return labels[auction.status];
  }

  attributeDisplay(attribute: RequestedAttributeValue): string {
    const value = attribute.value;
    if (typeof value === 'boolean') return value ? 'Ya' : 'Tidak';
    if (value && typeof value === 'object') return JSON.stringify(value);
    if (typeof value === 'string') {
      return attributeOptionLabel(value, attribute.categoryAttribute?.options);
    }
    return String(value ?? '-');
  }

  canSelectWinner(auction: Auction): boolean {
    return auction.status === 'OPEN' && new Date(auction.startAt).getTime() <= Date.now();
  }

  workflowStage(request: ServiceRequest, auction: Auction | null): number {
    if (request.status === 'CLOSED' || auction?.order) return 4;
    if (request.status === 'ON_AUCTION' || ['OPEN', 'SCHEDULED'].includes(auction?.status || ''))
      return 3;
    if (request.status === 'OPEN' || auction?.status === 'DRAFT') return 2;
    return 1;
  }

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
    if (append) this.loadingMore.set(true);
    else this.loading.set(true);
    this.loadMoreFailed.set(false);
    this.error.set(null);

    this.api
      .listMyRequestWorkspace(this.toWorkspaceFilters(page))
      .pipe(
        finalize(() => {
          if (append) this.loadingMore.set(false);
          else this.loading.set(false);
        }),
      )
      .subscribe({
        next: (result) => this.applyRequestPage(result, append),
        error: (error) => {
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

  // Step 2 holds the place as well as the time: location, schedule and budget.
  private scheduleBudgetValid(): boolean {
    this.requestFormSubmitted.set(true);
    const category = this.selectedCategory();
    if (
      category &&
      this.activeCategoryAttributes(category).some(
        (attribute) => attribute.isRequired && isPrimaryLocationAttribute(category, attribute),
      ) &&
      !this.address()
    ) {
      this.error.set('Lengkapi lokasi pelaksanaan dari provinsi hingga alamat jalan.');
      return false;
    }
    const controls = this.requestForm.controls;
    controls.startAt.markAsTouched();
    controls.endAt.markAsTouched();
    controls.maxBudget.markAsTouched();
    controls.currency.markAsTouched();

    if (
      controls.startAt.invalid ||
      controls.endAt.invalid ||
      controls.maxBudget.invalid ||
      controls.currency.invalid
    ) {
      return false;
    }

    const startAt = parseWibDateTime(controls.startAt.value);
    const endAt = parseWibDateTime(controls.endAt.value);
    if (startAt.getTime() <= Date.now()) {
      this.error.set('Jadwal layanan harus dimulai di masa mendatang.');
      return false;
    }
    if (endAt <= startAt) {
      this.error.set('Waktu layanan selesai harus setelah waktu mulai.');
      return false;
    }

    this.error.set(null);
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

  private clearConfirmations(): void {
    this.winnerConfirmationId.set(null);
    this.cancelRequestConfirmationId.set(null);
    this.cancelAuctionConfirmationId.set(null);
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
