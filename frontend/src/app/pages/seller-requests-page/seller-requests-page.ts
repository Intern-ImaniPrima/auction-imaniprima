import { DatePipe, DecimalPipe } from '@angular/common';
import { Component, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import {
  LucideAlertCircle,
  LucideArrowRight,
  LucideBadgeDollarSign,
  LucideBoxes,
  LucideCalendarClock,
  LucideCheckCircle2,
  LucideChevronLeft,
  LucideFileText,
  LucideGavel,
  LucideMapPin,
  LucideRefreshCw,
  LucideRoute,
  LucideSearch,
  LucideSend,
  LucideShieldCheck,
  LucideUndo2,
  LucideUserRound,
  LucideX,
} from '@lucide/angular';
import { Observable, catchError, finalize, forkJoin, map, of, switchMap } from 'rxjs';

import {
  MarketApiService,
  SellerBidHistoryFacets,
  SellerBidHistoryFilter,
  SellerBidHistoryFilters,
  SellerBidHistoryPage,
  SellerBidHistorySort,
  SellerOpportunityFacets,
  SellerOpportunityFilters,
  SellerOpportunityPage,
  SellerOpportunitySort,
} from '../../core/market-api.service';
import {
  Asset,
  Auction,
  Availability,
  Bid,
  RequestedAttributeValue,
} from '../../core/models';
import { SellerApiService } from '../../core/seller-api.service';
import { SellerAssetMatch, evaluateSellerAssetMatch } from './seller-request-match';

type SellerRequestTab = 'OPEN' | 'MY_BIDS';
type OpportunityFilter = 'ALL' | 'MATCHED' | 'URGENT';
type SellerRequestPageMode = 'LIST' | 'DETAIL' | 'BID';

@Component({
  selector: 'app-seller-requests-page',
  imports: [
    DatePipe,
    DecimalPipe,
    ReactiveFormsModule,
    RouterLink,
    LucideAlertCircle,
    LucideArrowRight,
    LucideBadgeDollarSign,
    LucideBoxes,
    LucideCalendarClock,
    LucideCheckCircle2,
    LucideChevronLeft,
    LucideFileText,
    LucideGavel,
    LucideMapPin,
    LucideRefreshCw,
    LucideRoute,
    LucideSearch,
    LucideSend,
    LucideShieldCheck,
    LucideUndo2,
    LucideUserRound,
    LucideX,
  ],
  templateUrl: './seller-requests-page.html',
  styleUrls: ['./seller-requests-page.scss', './seller-requests-clean.scss'],
})
export class SellerRequestsPage implements OnInit, OnDestroy {
  readonly pageSize = 6;
  readonly bidPageSize = 5;
  private readonly fb = inject(FormBuilder);
  private readonly marketApi = inject(MarketApiService);
  private readonly sellerApi = inject(SellerApiService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private searchTimer: ReturnType<typeof setTimeout> | null = null;
  private bidSearchTimer: ReturnType<typeof setTimeout> | null = null;

  readonly auctions = signal<Auction[]>([]);
  readonly bids = signal<Bid[]>([]);
  readonly assets = signal<Asset[]>([]);
  readonly availabilityByAsset = signal<Record<string, Availability[]>>({});
  readonly loading = signal(true);
  readonly loadFailed = signal(false);
  readonly action = signal<string | null>(null);
  readonly error = signal<string | null>(null);
  readonly notice = signal<string | null>(null);
  readonly activeTab = signal<SellerRequestTab>('OPEN');
  readonly opportunityFilter = signal<OpportunityFilter>('ALL');
  readonly query = signal('');
  readonly opportunitySort = signal<SellerOpportunitySort>('DEADLINE_ASC');
  readonly opportunityPage = signal(1);
  readonly opportunityTotal = signal(0);
  readonly opportunityFacets = signal<SellerOpportunityFacets>({ all: 0, matched: 0, urgent: 0 });
  readonly eligibleCountByAuction = signal<Record<string, number>>({});
  readonly loadingMore = signal(false);
  readonly bidLoading = signal(true);
  readonly bidLoadingMore = signal(false);
  readonly bidQuery = signal('');
  readonly bidStatusFilter = signal<SellerBidHistoryFilter>('ALL');
  readonly bidSort = signal<SellerBidHistorySort>('NEWEST');
  readonly bidPage = signal(1);
  readonly bidTotal = signal(0);
  readonly bidFacets = signal<SellerBidHistoryFacets>({
    all: 0,
    ACTIVE: 0,
    WITHDRAWN: 0,
    WINNING: 0,
    REJECTED: 0,
  });
  readonly bidFormSubmitted = signal(false);
  readonly bidSubmitted = signal(false);
  readonly withdrawConfirmationId = signal<string | null>(null);

  readonly bidForm = this.fb.nonNullable.group({
    assetId: ['', Validators.required],
    amount: [0, [Validators.required, Validators.min(1)]],
    notes: ['', [Validators.maxLength(1000)]],
  });

  readonly routeAuctionId = toSignal(
    this.route.paramMap.pipe(map((params) => params.get('auctionId'))),
    { initialValue: this.route.snapshot.paramMap.get('auctionId') },
  );
  readonly pageMode = toSignal(
    this.route.data.pipe(map((data) => (data['pageMode'] || 'LIST') as SellerRequestPageMode)),
    { initialValue: (this.route.snapshot.data['pageMode'] || 'LIST') as SellerRequestPageMode },
  );
  readonly listMode = computed(() => this.pageMode() === 'LIST');
  readonly detailMode = computed(() => this.pageMode() === 'DETAIL');
  readonly bidMode = computed(() => this.pageMode() === 'BID');
  readonly selectedAuctionId = computed(() => this.routeAuctionId());
  readonly selectedBidAssetId = toSignal(this.bidForm.controls.assetId.valueChanges, {
    initialValue: this.bidForm.controls.assetId.value,
  });
  readonly selectedBidAmount = toSignal(this.bidForm.controls.amount.valueChanges, {
    initialValue: this.bidForm.controls.amount.value,
  });

  readonly selectedAuction = computed(
    () => this.auctions().find((auction) => auction.id === this.selectedAuctionId()) || null,
  );
  readonly selectedRequest = computed(() => this.selectedAuction()?.serviceRequest || null);
  readonly filteredAuctions = computed(() => this.auctions());
  readonly selectedMatches = computed(() => this.matchesFor(this.selectedAuction()));
  readonly categoryMatches = computed(() =>
    this.selectedMatches().filter((match) => match.categoryMatches),
  );
  readonly eligibleMatches = computed(() =>
    this.selectedMatches().filter((match) => match.eligible),
  );
  readonly selectedBidMatch = computed(
    () =>
      this.eligibleMatches().find((match) => match.asset.id === this.selectedBidAssetId()) || null,
  );
  readonly bidOverBudget = computed(
    () => (this.selectedBidAmount() || 0) > (this.selectedAuction()?.startingPrice || 0),
  );
  readonly bidDifference = computed(() =>
    Math.abs((this.selectedAuction()?.startingPrice || 0) - (this.selectedBidAmount() || 0)),
  );
  readonly selectedAuctionBids = computed(() => {
    const auctionId = this.selectedAuctionId();
    if (!auctionId) return [];

    return this.bids()
      .filter((bid) => bid.auctionId === auctionId)
      .sort(
        (left, right) =>
          new Date(right.submittedAt).getTime() - new Date(left.submittedAt).getTime(),
      );
  });
  readonly sortedBids = computed(() => this.bids());
  readonly activeBidCount = computed(() => this.bidFacets().ACTIVE);
  readonly urgentAuctionCount = computed(() => this.opportunityFacets().urgent);
  readonly eligibleOpportunityCount = computed(() => this.opportunityFacets().matched);
  readonly remainingOpportunityCount = computed(() =>
    Math.max(0, this.opportunityTotal() - this.auctions().length),
  );
  readonly nextOpportunityBatchSize = computed(() =>
    Math.min(this.pageSize, this.remainingOpportunityCount()),
  );
  readonly remainingBidCount = computed(() => Math.max(0, this.bidTotal() - this.bids().length));
  readonly nextBidBatchSize = computed(() =>
    Math.min(this.bidPageSize, this.remainingBidCount()),
  );

  ngOnInit(): void {
    if (this.route.snapshot.queryParamMap.get('tab') === 'bids') {
      this.activeTab.set('MY_BIDS');
    }
    this.loadWorkspace();
  }

  ngOnDestroy(): void {
    if (this.searchTimer) clearTimeout(this.searchTimer);
    if (this.bidSearchTimer) clearTimeout(this.bidSearchTimer);
  }

  loadWorkspace(): void {
    this.loading.set(true);
    this.loadFailed.set(false);
    this.opportunityPage.set(1);
    this.opportunityTotal.set(0);
    this.bidPage.set(1);
    this.bidTotal.set(0);
    this.bidLoading.set(true);
    this.clearFeedback();

    const detailAuctionId = this.listMode() ? null : this.selectedAuctionId();
    forkJoin({
      opportunities: this.marketApi.listSellerOpportunities(this.toOpportunityFilters(1)),
      bids: this.marketApi.listMyBids(
        detailAuctionId
          ? { auctionId: detailAuctionId, page: 1, limit: 20 }
          : this.toBidFilters(1),
      ),
      assets: this.sellerApi.listMyListings({ status: 'ACTIVE', limit: 100 }),
      detailAuction: detailAuctionId ? this.marketApi.getAuction(detailAuctionId) : of(null),
    })
      .pipe(
        switchMap((result) =>
          this.loadAvailabilities(result.assets.items).pipe(
            map((availabilityByAsset) => ({ ...result, availabilityByAsset })),
          ),
        ),
        finalize(() => {
          this.loading.set(false);
          this.bidLoading.set(false);
        }),
      )
      .subscribe({
        next: ({ opportunities, bids, assets, detailAuction, availabilityByAsset }) => {
          this.loadFailed.set(false);
          this.applyOpportunityPage(opportunities, false);
          if (
            detailAuction &&
            !opportunities.items.some((item) => item.auction.id === detailAuction.id)
          ) {
            this.auctions.update((current) => [...current, detailAuction]);
          }
          this.applyBidPage(bids, false);
          this.assets.set(assets.items);
          this.availabilityByAsset.set(availabilityByAsset);

          const selected = this.auctions().find((auction) => auction.id === this.routeAuctionId());
          if (this.bidMode() && selected) this.prepareBidForm(selected);
        },
        error: (error) => {
          this.loadFailed.set(true);
          this.error.set(this.errorMessage(error, 'Permintaan buyer belum dapat dimuat.'));
        },
      });
  }

  setTab(tab: SellerRequestTab): void {
    this.activeTab.set(tab);
    this.withdrawConfirmationId.set(null);
    this.clearFeedback();
  }

  setOpportunityFilter(filter: OpportunityFilter): void {
    if (this.opportunityFilter() === filter) return;
    this.opportunityFilter.set(filter);
    this.loadOpportunityPage(1);
  }

  setBidStatusFilter(status: SellerBidHistoryFilter): void {
    if (this.bidStatusFilter() === status) return;
    this.bidStatusFilter.set(status);
    this.loadBidPage(1);
  }

  selectAuction(auctionId: string): void {
    this.withdrawConfirmationId.set(null);
    this.clearFeedback();
    void this.router.navigate(['/seller/requests', auctionId]);
  }

  updateQuery(event: Event): void {
    this.query.set((event.target as HTMLInputElement).value);
    if (this.searchTimer) clearTimeout(this.searchTimer);
    this.searchTimer = setTimeout(() => this.loadOpportunityPage(1), 300);
  }

  updateOpportunitySort(event: Event): void {
    this.opportunitySort.set((event.target as HTMLSelectElement).value as SellerOpportunitySort);
    this.loadOpportunityPage(1);
  }

  updateBidQuery(event: Event): void {
    this.bidQuery.set((event.target as HTMLInputElement).value);
    if (this.bidSearchTimer) clearTimeout(this.bidSearchTimer);
    this.bidSearchTimer = setTimeout(() => this.loadBidPage(1), 300);
  }

  updateBidSort(event: Event): void {
    this.bidSort.set((event.target as HTMLSelectElement).value as SellerBidHistorySort);
    this.loadBidPage(1);
  }

  showMoreOpportunities(): void {
    if (this.loadingMore() || this.remainingOpportunityCount() === 0) return;
    this.loadOpportunityPage(this.opportunityPage() + 1, true);
  }

  showMoreBids(): void {
    if (this.bidLoadingMore() || this.remainingBidCount() === 0) return;
    this.loadBidPage(this.bidPage() + 1, true);
  }

  openBid(): void {
    const auction = this.selectedAuction();
    const eligible = this.eligibleMatches();

    if (!auction || !this.isAcceptingBids(auction)) {
      this.error.set('Permintaan ini tidak lagi menerima penawaran.');
      return;
    }

    if (eligible.length === 0) {
      this.error.set(
        'Belum ada listing aktif dengan spesifikasi dan jadwal yang memenuhi permintaan ini.',
      );
      return;
    }

    this.clearFeedback();
    void this.router.navigate(['/seller/requests', auction.id, 'bid']);
  }

  closeBid(): void {
    if (this.action() === 'create-bid') return;
    this.bidFormSubmitted.set(false);
    const auctionId = this.selectedAuctionId();
    void this.router.navigate(auctionId ? ['/seller/requests', auctionId] : ['/seller/requests']);
  }

  submitBid(): void {
    this.bidFormSubmitted.set(true);
    this.bidForm.markAllAsTouched();
    const auction = this.selectedAuction();

    if (!auction || this.bidForm.invalid || this.action()) return;

    const value = this.bidForm.getRawValue();
    const selectedMatch = this.eligibleMatches().find((match) => match.asset.id === value.assetId);

    if (!selectedMatch) {
      this.error.set('Listing yang dipilih tidak lagi memenuhi permintaan buyer.');
      return;
    }

    this.action.set('create-bid');
    this.clearFeedback();
    this.marketApi
      .createBid({
        auctionId: auction.id,
        assetId: value.assetId,
        amount: value.amount,
        currency: auction.currency,
        notes: value.notes.trim() || undefined,
      })
      .pipe(finalize(() => this.action.set(null)))
      .subscribe({
        next: (bid) => {
          this.bids.update((bids) => [bid, ...bids]);
          this.bidSubmitted.set(true);
          this.notice.set('Penawaran berhasil dikirim kepada buyer.');
        },
        error: (error) =>
          this.error.set(this.errorMessage(error, 'Penawaran belum berhasil dikirim.')),
      });
  }

  requestWithdraw(bidId: string): void {
    this.withdrawConfirmationId.set(bidId);
    this.clearFeedback();
  }

  cancelWithdraw(): void {
    this.withdrawConfirmationId.set(null);
  }

  withdrawBid(bid: Bid): void {
    if (bid.status !== 'ACTIVE' || this.action()) return;

    this.action.set(`withdraw:${bid.id}`);
    this.clearFeedback();
    this.marketApi
      .withdrawBid(bid.id)
      .pipe(finalize(() => this.action.set(null)))
      .subscribe({
        next: (updated) => {
          this.withdrawConfirmationId.set(null);
          this.notice.set('Penawaran telah ditarik.');
          if (this.listMode()) {
            this.loadBidPage(1);
          } else {
            this.bids.update((bids) =>
              bids.map((item) => (item.id === updated.id ? updated : item)),
            );
          }
        },
        error: (error) =>
          this.error.set(this.errorMessage(error, 'Penawaran belum dapat ditarik.')),
      });
  }

  matchesFor(auction: Auction | null): SellerAssetMatch[] {
    const request = auction?.serviceRequest;
    if (!request) return [];

    return this.assets()
      .map((asset) =>
        evaluateSellerAssetMatch(asset, request, this.availabilityByAsset()[asset.id] || []),
      )
      .sort((left, right) => Number(right.eligible) - Number(left.eligible));
  }

  matchCountFor(auction: Auction): number {
    return (
      this.eligibleCountByAuction()[auction.id] ??
      this.matchesFor(auction).filter((match) => match.eligible).length
    );
  }

  activeBidFor(auctionId: string): Bid | null {
    return (
      this.bids().find((bid) => bid.auctionId === auctionId && bid.status === 'ACTIVE') || null
    );
  }

  auctionForBid(bid: Bid): Auction | null {
    return bid.auction || this.auctions().find((auction) => auction.id === bid.auctionId) || null;
  }

  attributeValue(attribute: RequestedAttributeValue): string {
    const value = attribute.value;
    if (typeof value === 'boolean') return value ? 'Ya' : 'Tidak';
    if (value && typeof value === 'object') return JSON.stringify(value);
    return String(value ?? '-');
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

  deadlineLabel(endAt: string): string {
    const hours = this.hoursUntil(endAt);
    if (hours <= 0) return 'Berakhir';
    if (hours < 1) return 'Kurang dari 1 jam';
    if (hours < 24) return `${Math.ceil(hours)} jam lagi`;
    return `${Math.ceil(hours / 24)} hari lagi`;
  }

  hoursUntilForTemplate(endAt: string): number {
    return this.hoursUntil(endAt);
  }

  isAcceptingBids(auction: Auction): boolean {
    const now = Date.now();
    return (
      auction.status === 'OPEN' &&
      new Date(auction.startAt).getTime() <= now &&
      new Date(auction.endAt).getTime() > now
    );
  }

  private loadOpportunityPage(page: number, append = false): void {
    if (append) this.loadingMore.set(true);
    else this.loading.set(true);
    this.error.set(null);

    this.marketApi
      .listSellerOpportunities(this.toOpportunityFilters(page))
      .pipe(
        finalize(() => {
          if (append) this.loadingMore.set(false);
          else this.loading.set(false);
        }),
      )
      .subscribe({
        next: (result) => this.applyOpportunityPage(result, append),
        error: (error) => {
          this.error.set(this.errorMessage(error, 'Peluang seller belum dapat diperbarui.'));
        },
      });
  }

  private loadBidPage(page: number, append = false): void {
    if (append) this.bidLoadingMore.set(true);
    else this.bidLoading.set(true);
    this.error.set(null);

    this.marketApi
      .listMyBids(this.toBidFilters(page))
      .pipe(
        finalize(() => {
          if (append) this.bidLoadingMore.set(false);
          else this.bidLoading.set(false);
        }),
      )
      .subscribe({
        next: (result) => this.applyBidPage(result, append),
        error: (error) => {
          this.error.set(this.errorMessage(error, 'Riwayat penawaran belum dapat diperbarui.'));
        },
      });
  }

  private toOpportunityFilters(page: number): SellerOpportunityFilters {
    const filters: SellerOpportunityFilters = {
      filter: this.opportunityFilter(),
      sort: this.opportunitySort(),
      page,
      limit: this.pageSize,
    };
    const query = this.query().trim();
    if (query) filters.query = query;
    return filters;
  }

  private toBidFilters(page: number): SellerBidHistoryFilters {
    const filters: SellerBidHistoryFilters = {
      status: this.bidStatusFilter(),
      sort: this.bidSort(),
      page,
      limit: this.bidPageSize,
    };
    const query = this.bidQuery().trim();
    if (query) filters.query = query;
    return filters;
  }

  private applyOpportunityPage(result: SellerOpportunityPage, append: boolean): void {
    const auctions = result.items.map((item) => item.auction);
    const counts = Object.fromEntries(
      result.items.map((item) => [item.auction.id, item.eligibleListingCount]),
    );
    this.auctions.update((current) => (append ? [...current, ...auctions] : auctions));
    this.eligibleCountByAuction.update((current) => (append ? { ...current, ...counts } : counts));
    this.opportunityPage.set(result.meta.page);
    this.opportunityTotal.set(result.meta.total);
    this.opportunityFacets.set(result.facets);
  }

  private applyBidPage(result: SellerBidHistoryPage, append: boolean): void {
    this.bids.update((current) => (append ? [...current, ...result.items] : result.items));
    this.bidPage.set(result.meta.page);
    this.bidTotal.set(result.meta.total);

    if (result.facets) {
      this.bidFacets.set(result.facets);
      return;
    }

    const fallback = result.items.reduce(
      (facets, bid) => {
        facets.all += 1;
        facets[bid.status] += 1;
        return facets;
      },
      { all: 0, ACTIVE: 0, WITHDRAWN: 0, WINNING: 0, REJECTED: 0 } as SellerBidHistoryFacets,
    );
    this.bidFacets.set(fallback);
  }

  private loadAvailabilities(assets: Asset[]): Observable<Record<string, Availability[]>> {
    if (assets.length === 0) return of({});

    return forkJoin(
      assets.map((asset) =>
        this.sellerApi.listAvailabilities(asset.id).pipe(
          map((result) => [asset.id, result.items] as const),
          catchError(() => of([asset.id, []] as const)),
        ),
      ),
    ).pipe(map((entries) => Object.fromEntries(entries)));
  }

  private prepareBidForm(auction: Auction): void {
    const eligible = this.matchesFor(auction).filter((match) => match.eligible);
    const currentBid = this.bids().find(
      (bid) => bid.auctionId === auction.id && bid.status === 'ACTIVE',
    );
    const referenceAmount = currentBid?.amount || auction.startingPrice;
    const suggestedAmount = Math.max(1, referenceAmount - (auction.bidStepAmount || 1));

    this.bidForm.controls.amount.setValidators([
      Validators.required,
      Validators.min(1),
      Validators.max(auction.startingPrice),
    ]);
    this.bidForm.reset({
      assetId: eligible[0]?.asset.id || '',
      amount: suggestedAmount,
      notes: '',
    });
    this.bidForm.controls.amount.updateValueAndValidity();
    this.bidFormSubmitted.set(false);
    this.bidSubmitted.set(false);
  }

  private hoursUntil(value: string): number {
    return (new Date(value).getTime() - Date.now()) / 3_600_000;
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
