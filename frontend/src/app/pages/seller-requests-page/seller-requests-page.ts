import { DatePipe, DecimalPipe } from '@angular/common';
import { Component, OnInit, computed, inject, signal } from '@angular/core';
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

import { MarketApiService } from '../../core/market-api.service';
import { Asset, Auction, Availability, Bid, RequestedAttributeValue } from '../../core/models';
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
export class SellerRequestsPage implements OnInit {
  private readonly fb = inject(FormBuilder);
  private readonly marketApi = inject(MarketApiService);
  private readonly sellerApi = inject(SellerApiService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);

  readonly auctions = signal<Auction[]>([]);
  readonly bids = signal<Bid[]>([]);
  readonly assets = signal<Asset[]>([]);
  readonly availabilityByAsset = signal<Record<string, Availability[]>>({});
  readonly loading = signal(true);
  readonly action = signal<string | null>(null);
  readonly error = signal<string | null>(null);
  readonly notice = signal<string | null>(null);
  readonly activeTab = signal<SellerRequestTab>('OPEN');
  readonly opportunityFilter = signal<OpportunityFilter>('ALL');
  readonly query = signal('');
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
  readonly filteredAuctions = computed(() => {
    const query = this.query().trim().toLowerCase();
    const filter = this.opportunityFilter();
    const auctions = [...this.auctions()].sort(
      (left, right) => new Date(left.endAt).getTime() - new Date(right.endAt).getTime(),
    );

    return auctions.filter((auction) => {
      if (filter === 'MATCHED' && !this.matchesFor(auction).some((match) => match.eligible)) {
        return false;
      }
      if (filter === 'URGENT') {
        const hours = this.hoursUntil(auction.endAt);
        if (hours <= 0 || hours > 24) return false;
      }
      if (!query) return true;

      const request = auction.serviceRequest;
      return [
        auction.title,
        auction.description,
        request?.title,
        request?.description,
        request?.category?.name,
        request?.originLocation,
        request?.destinationLocation,
        request?.buyer?.name,
      ]
        .filter(Boolean)
        .some((value) => String(value).toLowerCase().includes(query));
    });
  });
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
  readonly bidDifference = computed(() =>
    Math.max(0, (this.selectedAuction()?.startingPrice || 0) - (this.selectedBidAmount() || 0)),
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
  readonly sortedBids = computed(() =>
    [...this.bids()].sort(
      (left, right) => new Date(right.submittedAt).getTime() - new Date(left.submittedAt).getTime(),
    ),
  );
  readonly activeBidCount = computed(
    () => this.bids().filter((bid) => bid.status === 'ACTIVE').length,
  );
  readonly urgentAuctionCount = computed(
    () =>
      this.auctions().filter((auction) => {
        const hours = this.hoursUntil(auction.endAt);
        return hours > 0 && hours <= 24;
      }).length,
  );
  readonly eligibleOpportunityCount = computed(
    () =>
      this.auctions().filter((auction) => this.matchesFor(auction).some((match) => match.eligible))
        .length,
  );

  ngOnInit(): void {
    if (this.route.snapshot.queryParamMap.get('tab') === 'bids') {
      this.activeTab.set('MY_BIDS');
    }
    this.loadWorkspace();
  }

  loadWorkspace(): void {
    this.loading.set(true);
    this.clearFeedback();

    forkJoin({
      auctions: this.marketApi.listAuctions({ auctionType: 'REVERSE', status: 'OPEN' }),
      bids: this.marketApi.listMyBids(),
      assets: this.sellerApi.listMyListings({ status: 'ACTIVE', limit: 100 }),
    })
      .pipe(
        switchMap((result) =>
          this.loadAvailabilities(result.assets.items).pipe(
            map((availabilityByAsset) => ({ ...result, availabilityByAsset })),
          ),
        ),
        finalize(() => this.loading.set(false)),
      )
      .subscribe({
        next: ({ auctions, bids, assets, availabilityByAsset }) => {
          this.auctions.set(auctions.items);
          this.bids.set(bids.items);
          this.assets.set(assets.items);
          this.availabilityByAsset.set(availabilityByAsset);

          const selected = auctions.items.find((auction) => auction.id === this.routeAuctionId());
          if (this.bidMode() && selected) this.prepareBidForm(selected);
        },
        error: (error) =>
          this.error.set(this.errorMessage(error, 'Permintaan buyer belum dapat dimuat.')),
      });
  }

  setTab(tab: SellerRequestTab): void {
    this.activeTab.set(tab);
    this.withdrawConfirmationId.set(null);
    this.clearFeedback();
  }

  setOpportunityFilter(filter: OpportunityFilter): void {
    this.opportunityFilter.set(filter);
  }

  selectAuction(auctionId: string): void {
    this.withdrawConfirmationId.set(null);
    this.clearFeedback();
    void this.router.navigate(['/seller/requests', auctionId]);
  }

  updateQuery(event: Event): void {
    this.query.set((event.target as HTMLInputElement).value);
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
          this.bids.update((bids) => bids.map((item) => (item.id === updated.id ? updated : item)));
          this.withdrawConfirmationId.set(null);
          this.notice.set('Penawaran telah ditarik.');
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
    return this.matchesFor(auction).filter((match) => match.eligible).length;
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
