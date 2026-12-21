import { ButtonDirective } from '../../shared/button/button.directive';
import { DatePipe } from '@angular/common';
import { isNoPreference } from '../../core/request-preference';
import { requestReferenceImages } from '../../core/request-reference-images';
import {
  Component,
  OnDestroy,
  OnInit,
  computed,
  effect,
  inject,
  signal,
  untracked,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { listingImageUrl } from '../../core/listing-media';
import { Showcase, ShowcaseSide, ShowcaseSlide } from '../../shared/showcase/showcase';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { AppIcon } from '../../shared/icon/icon';
import { Observable, Subscription, finalize, forkJoin, map, of, switchMap } from 'rxjs';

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
import { Asset, Auction, Availability, Bid, RequestedAttributeValue } from '../../core/models';
import { SellerApiService } from '../../core/seller-api.service';
import { attributeOptionLabel } from '../../core/category-attributes';
import {
  SellerAssetMatch,
  evaluateSellerAssetMatch,
  pickShowcaseSlides,
  pickSideImage,
  sortMatchesByFit,
} from './seller-request-match';
import { MoneyPipe } from '../../shared/money.pipe';
import { AppFeedback } from '../../shared/feedback/feedback';
import { LoadMore } from '../../shared/load-more/load-more';
import { Spinner } from '../../shared/spinner/spinner';

type SellerRequestTab = 'OPEN' | 'MY_BIDS';
type OpportunityFilter = 'ALL' | 'MATCHED' | 'URGENT';
type SellerRequestPageMode = 'LIST' | 'DETAIL';

@Component({
  selector: 'app-seller-requests-page',
  imports: [
    Showcase,
    Spinner,
    LoadMore,
    MoneyPipe,
    DatePipe,
    RouterLink,
    AppIcon,
    ButtonDirective,
    AppFeedback,
  ],
  templateUrl: './seller-requests-page.html',
  styleUrls: [
    './seller-requests-page.scss',
    './seller-requests-clean.scss',
    './seller-requests-mobile.scss',
  ],
})
export class SellerRequestsPage implements OnInit, OnDestroy {
  readonly pageSize = 6;
  readonly bidPageSize = 5;
  private readonly marketApi = inject(MarketApiService);
  private readonly sellerApi = inject(SellerApiService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private searchTimer: ReturnType<typeof setTimeout> | null = null;
  private workspaceSubscription: Subscription | null = null;
  private opportunitySubscription: Subscription | null = null;
  private bidSubscription: Subscription | null = null;
  private detailSubscription: Subscription | null = null;
  private workspaceSequence = 0;
  private opportunitySequence = 0;
  private bidSequence = 0;
  private fetchedDetailId: string | null = null;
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
  readonly opportunityFilter = signal<OpportunityFilter>('MATCHED');
  readonly query = signal('');
  readonly opportunitySort = signal<SellerOpportunitySort>('DEADLINE_ASC');
  readonly opportunityPage = signal(1);
  readonly opportunityTotal = signal(0);
  readonly opportunityFacets = signal<SellerOpportunityFacets>({ all: 0, matched: 0, urgent: 0 });
  readonly eligibleCountByAuction = signal<Record<string, number>>({});
  readonly loadingMore = signal(false);
  readonly loadMoreFailed = signal(false);
  readonly bidLoading = signal(true);
  readonly bidLoadingMore = signal(false);
  readonly bidLoadMoreFailed = signal(false);
  readonly bidQuery = signal('');
  readonly bidStatusFilter = signal<SellerBidHistoryFilter>('ALL');
  readonly bidSort = signal<SellerBidHistorySort>('NEWEST');
  readonly bidPage = signal(1);
  readonly bidTotal = signal(0);

  // Showcase: open buyer requests, pictured by the seller's own listing of the same category.
  // (The rental catalogue belongs to Buyers.)
  private readonly categoryPhotos = computed(() => {
    const photos = new Map<string, string>();
    for (const asset of this.assets()) {
      const url = listingImageUrl(asset);
      if (asset.categoryId && url && !photos.has(asset.categoryId))
        photos.set(asset.categoryId, url);
    }
    return photos;
  });
  readonly showcaseSlides = computed<ShowcaseSlide[]>(() =>
    pickShowcaseSlides(
      this.auctions()
        .filter((auction) => auction.status === 'OPEN' && auction.serviceRequest)
        .map((auction) => {
          const request = auction.serviceRequest!;
          const budget = request.maxBudget
            ? `Anggaran ${new MoneyPipe().transform(request.maxBudget, request.currency)}`
            : 'Anggaran terbuka';
          return {
            image:
              requestReferenceImages(request.metadata)[0]?.url ??
              this.categoryPhotos().get(request.categoryId ?? '') ??
              null,
            chip: [request.category?.name, request.originLocation?.split(',').slice(-1)[0]?.trim()]
              .filter(Boolean)
              .join(' · '),
            title: request.title,
            subtitle: budget,
            link: ['/seller/requests', auction.id],
          };
        }),
    ),
  );
  readonly showcaseSide = computed<ShowcaseSide>(() => ({
    image: pickSideImage([...this.categoryPhotos().values()], this.showcaseSlides()),
    title: 'Produk yang cocok, peluang yang lebih banyak',
    subtitle: 'Permintaan dicocokkan dengan kategori produk aktif Anda.',
    action: 'Kelola produk',
    link: ['/assets'],
  }));
  readonly bidFacets = signal<SellerBidHistoryFacets>({
    all: 0,
    ACTIVE: 0,
    WITHDRAWN: 0,
    WINNING: 0,
    REJECTED: 0,
  });
  readonly withdrawConfirmationId = signal<string | null>(null);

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
  readonly selectedAuctionId = computed(() => this.routeAuctionId());

  readonly selectedAuction = computed(
    () => this.auctions().find((auction) => auction.id === this.selectedAuctionId()) || null,
  );
  readonly selectedRequest = computed(() => this.selectedAuction()?.serviceRequest || null);
  readonly filteredAuctions = computed(() => this.auctions());
  readonly selectedMatches = computed(() => this.matchesFor(this.selectedAuction()));
  readonly categoryMatches = computed(() =>
    sortMatchesByFit(this.selectedMatches().filter((match) => match.categoryMatches)),
  );
  readonly eligibleMatches = computed(() =>
    this.selectedMatches().filter((match) => match.eligible),
  );
  readonly someMatchesLackSchedule = computed(() =>
    this.categoryMatches().some((match) => !match.scheduleMatches),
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
  readonly remainingBidCount = computed(() => Math.max(0, this.bidTotal() - this.bids().length));

  constructor() {
    effect(() => {
      const detailId = this.detailMode() ? this.selectedAuctionId() : null;
      const isLoading = this.loading();
      untracked(() => {
        if (!detailId || isLoading) return;
        if (this.auctions().some((auction) => auction.id === detailId)) {
          this.fetchedDetailId = detailId;
          return;
        }
        if (this.fetchedDetailId === detailId) return;
        this.fetchedDetailId = detailId;
        this.detailSubscription?.unsubscribe();
        this.detailSubscription = this.marketApi.getAuction(detailId).subscribe({
          next: (auction) => {
            if (!auction || this.selectedAuctionId() !== detailId) return;
            this.auctions.update((current) =>
              current.some((item) => item.id === auction.id) ? current : [...current, auction],
            );
          },
          error: () => {},
        });
      });
    });
  }

  ngOnInit(): void {
    if (this.route.snapshot.queryParamMap.get('tab') === 'bids') {
      this.activeTab.set('MY_BIDS');
    }
    this.loadWorkspace();
  }

  ngOnDestroy(): void {
    ++this.workspaceSequence;
    ++this.opportunitySequence;
    ++this.bidSequence;
    if (this.searchTimer) clearTimeout(this.searchTimer);
    if (this.bidSearchTimer) clearTimeout(this.bidSearchTimer);
    this.workspaceSubscription?.unsubscribe();
    this.opportunitySubscription?.unsubscribe();
    this.bidSubscription?.unsubscribe();
    this.detailSubscription?.unsubscribe();
  }

  loadWorkspace(): void {
    const sequence = ++this.workspaceSequence;
    this.workspaceSubscription?.unsubscribe();
    this.opportunitySubscription?.unsubscribe();
    this.bidSubscription?.unsubscribe();
    this.loading.set(true);
    this.loadFailed.set(false);
    this.opportunityPage.set(1);
    this.opportunityTotal.set(0);
    this.bidPage.set(1);
    this.bidTotal.set(0);
    this.bidLoading.set(true);
    this.clearFeedback();

    const detailAuctionId = this.listMode() ? null : this.selectedAuctionId();
    this.workspaceSubscription = forkJoin({
      opportunities: this.marketApi.listSellerOpportunities(this.toOpportunityFilters(1)),
      bids: this.marketApi.listMyBids(
        detailAuctionId ? { auctionId: detailAuctionId, page: 1, limit: 20 } : this.toBidFilters(1),
      ),
      assets: this.sellerApi.listBidResources(undefined, true),
      detailAuction: detailAuctionId ? this.marketApi.getAuction(detailAuctionId) : of(null),
    })
      .pipe(
        switchMap((result) =>
          this.loadAvailabilities(result.assets).pipe(
            map((availabilityByAsset) => ({ ...result, availabilityByAsset })),
          ),
        ),
        finalize(() => {
          if (sequence !== this.workspaceSequence) return;
          this.loading.set(false);
          this.bidLoading.set(false);
        }),
      )
      .subscribe({
        next: ({ opportunities, bids, assets, detailAuction, availabilityByAsset }) => {
          if (sequence !== this.workspaceSequence) return;
          this.loadFailed.set(false);
          this.applyOpportunityPage(opportunities, false);
          if (
            detailAuction &&
            !opportunities.items.some((item) => item.auction.id === detailAuction.id)
          ) {
            this.auctions.update((current) => [...current, detailAuction]);
          }
          this.applyBidPage(bids, false);
          this.assets.set(assets);
          this.availabilityByAsset.set(availabilityByAsset);
        },
        error: (error) => {
          if (sequence !== this.workspaceSequence) return;
          this.loadFailed.set(true);
          this.error.set(this.errorMessage(error, 'Kebutuhan Buyer belum dapat dimuat.'));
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

    if (!auction || !this.isAcceptingBids(auction)) {
      this.error.set('Permintaan ini tidak lagi menerima penawaran.');
      return;
    }
    if (!auction.serviceRequest?.categoryId) {
      this.error.set('Kebutuhan ini belum memiliki kategori. Buyer perlu memperbaikinya dulu.');
      return;
    }

    this.clearFeedback();
    void this.router.navigate(['/seller/requests', auction.id, 'bid']);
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
    if (isNoPreference(value)) return 'Tidak ada preferensi';
    if (typeof value === 'boolean') return value ? 'Ya' : 'Tidak';
    if (value && typeof value === 'object') return JSON.stringify(value);
    return attributeOptionLabel(String(value ?? '-'), attribute.categoryAttribute?.options);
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
    const sequence = ++this.opportunitySequence;
    this.opportunitySubscription?.unsubscribe();
    if (append) this.loadingMore.set(true);
    else this.loading.set(true);
    this.loadMoreFailed.set(false);
    this.error.set(null);

    this.opportunitySubscription = this.marketApi
      .listSellerOpportunities(this.toOpportunityFilters(page))
      .pipe(
        finalize(() => {
          if (sequence !== this.opportunitySequence) return;
          if (append) this.loadingMore.set(false);
          else this.loading.set(false);
        }),
      )
      .subscribe({
        next: (result) => {
          if (sequence !== this.opportunitySequence) return;
          this.applyOpportunityPage(result, append);
        },
        error: (error) => {
          if (sequence !== this.opportunitySequence) return;
          if (append) this.loadMoreFailed.set(true);
          this.error.set(this.errorMessage(error, 'Peluang seller belum dapat diperbarui.'));
        },
      });
  }

  private loadBidPage(page: number, append = false): void {
    const sequence = ++this.bidSequence;
    this.bidSubscription?.unsubscribe();
    if (append) this.bidLoadingMore.set(true);
    else this.bidLoading.set(true);
    this.bidLoadMoreFailed.set(false);
    this.error.set(null);

    this.bidSubscription = this.marketApi
      .listMyBids(this.toBidFilters(page))
      .pipe(
        finalize(() => {
          if (sequence !== this.bidSequence) return;
          if (append) this.bidLoadingMore.set(false);
          else this.bidLoading.set(false);
        }),
      )
      .subscribe({
        next: (result) => {
          if (sequence !== this.bidSequence) return;
          this.applyBidPage(result, append);
        },
        error: (error) => {
          if (sequence !== this.bidSequence) return;
          if (append) this.bidLoadMoreFailed.set(true);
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
        this.sellerApi
          .listAvailableSlots(asset.id)
          .pipe(map((slots) => [asset.id, slots] as const)),
      ),
    ).pipe(map((entries) => Object.fromEntries(entries)));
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
