import { DatePipe, DecimalPipe } from '@angular/common';
import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { RouterLink } from '@angular/router';
import {
  LucideAlertCircle,
  LucideArrowRight,
  LucideBadgeDollarSign,
  LucideBoxes,
  LucideCalendarClock,
  LucideCheckCircle2,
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
  LucideX
} from '@lucide/angular';
import { Observable, catchError, finalize, forkJoin, map, of, switchMap } from 'rxjs';

import { MarketApiService } from '../../core/market-api.service';
import { Asset, Auction, Availability, Bid, PageResult, RequestedAttributeValue } from '../../core/models';
import { SellerApiService } from '../../core/seller-api.service';
import { SellerAssetMatch, evaluateSellerAssetMatch } from './seller-request-match';

type SellerRequestTab = 'OPEN' | 'MY_BIDS';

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
    LucideX
  ],
  templateUrl: './seller-requests-page.html',
  styleUrl: './seller-requests-page.scss'
})
export class SellerRequestsPage implements OnInit {
  private readonly fb = inject(FormBuilder);
  private readonly marketApi = inject(MarketApiService);
  private readonly sellerApi = inject(SellerApiService);

  readonly auctions = signal<Auction[]>([]);
  readonly bids = signal<Bid[]>([]);
  readonly assets = signal<Asset[]>([]);
  readonly availabilityByAsset = signal<Record<string, Availability[]>>({});
  readonly loading = signal(true);
  readonly action = signal<string | null>(null);
  readonly error = signal<string | null>(null);
  readonly notice = signal<string | null>(null);
  readonly activeTab = signal<SellerRequestTab>('OPEN');
  readonly query = signal('');
  readonly selectedAuctionId = signal<string | null>(null);
  readonly showBidDialog = signal(false);
  readonly bidFormSubmitted = signal(false);
  readonly withdrawConfirmationId = signal<string | null>(null);

  readonly bidForm = this.fb.nonNullable.group({
    assetId: ['', Validators.required],
    amount: [0, [Validators.required, Validators.min(1)]],
    notes: ['', [Validators.maxLength(1000)]]
  });

  readonly selectedAuction = computed(
    () => this.auctions().find((auction) => auction.id === this.selectedAuctionId()) || null
  );
  readonly selectedRequest = computed(() => this.selectedAuction()?.serviceRequest || null);
  readonly filteredAuctions = computed(() => {
    const query = this.query().trim().toLowerCase();
    const auctions = [...this.auctions()].sort(
      (left, right) => new Date(left.endAt).getTime() - new Date(right.endAt).getTime()
    );

    if (!query) return auctions;

    return auctions.filter((auction) => {
      const request = auction.serviceRequest;
      return [
        auction.title,
        auction.description,
        request?.title,
        request?.description,
        request?.category?.name,
        request?.originLocation,
        request?.destinationLocation,
        request?.buyer?.name
      ]
        .filter(Boolean)
        .some((value) => String(value).toLowerCase().includes(query));
    });
  });
  readonly selectedMatches = computed(() => this.matchesFor(this.selectedAuction()));
  readonly categoryMatches = computed(() =>
    this.selectedMatches().filter((match) => match.categoryMatches)
  );
  readonly eligibleMatches = computed(() =>
    this.selectedMatches().filter((match) => match.eligible)
  );
  readonly selectedAuctionBids = computed(() => {
    const auctionId = this.selectedAuctionId();
    if (!auctionId) return [];

    return this.bids()
      .filter((bid) => bid.auctionId === auctionId)
      .sort((left, right) => new Date(right.submittedAt).getTime() - new Date(left.submittedAt).getTime());
  });
  readonly sortedBids = computed(() =>
    [...this.bids()].sort(
      (left, right) => new Date(right.submittedAt).getTime() - new Date(left.submittedAt).getTime()
    )
  );
  readonly activeBidCount = computed(
    () => this.bids().filter((bid) => bid.status === 'ACTIVE').length
  );
  readonly urgentAuctionCount = computed(
    () =>
      this.auctions().filter((auction) => {
        const hours = this.hoursUntil(auction.endAt);
        return hours > 0 && hours <= 24;
      }).length
  );
  readonly eligibleOpportunityCount = computed(
    () => this.auctions().filter((auction) => this.matchesFor(auction).some((match) => match.eligible)).length
  );

  ngOnInit(): void {
    this.loadWorkspace();
  }

  loadWorkspace(): void {
    this.loading.set(true);
    this.clearFeedback();

    forkJoin({
      auctions: this.marketApi.listAuctions({ auctionType: 'REVERSE', status: 'OPEN' }),
      bids: this.marketApi.listMyBids(),
      assets: this.sellerApi.listMyListings({ status: 'ACTIVE', limit: 100 })
    })
      .pipe(
        switchMap((result) =>
          this.loadAvailabilities(result.assets.items).pipe(
            map((availabilityByAsset) => ({ ...result, availabilityByAsset }))
          )
        ),
        finalize(() => this.loading.set(false))
      )
      .subscribe({
        next: ({ auctions, bids, assets, availabilityByAsset }) => {
          this.auctions.set(auctions.items);
          this.bids.set(bids.items);
          this.assets.set(assets.items);
          this.availabilityByAsset.set(availabilityByAsset);

          const currentId = this.selectedAuctionId();
          const selectedStillExists = auctions.items.some((auction) => auction.id === currentId);
          this.selectedAuctionId.set(
            selectedStillExists ? currentId : this.firstAuctionId(auctions.items)
          );
        },
        error: (error) =>
          this.error.set(this.errorMessage(error, 'Permintaan buyer belum dapat dimuat.'))
      });
  }

  setTab(tab: SellerRequestTab): void {
    this.activeTab.set(tab);
    this.withdrawConfirmationId.set(null);
    this.clearFeedback();
  }

  selectAuction(auctionId: string): void {
    this.selectedAuctionId.set(auctionId);
    this.withdrawConfirmationId.set(null);
    this.clearFeedback();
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
      this.error.set('Belum ada listing aktif dengan spesifikasi dan jadwal yang memenuhi permintaan ini.');
      return;
    }

    const currentBid = this.selectedAuctionBids().find((bid) => bid.status === 'ACTIVE');
    const referenceAmount = currentBid?.amount || auction.startingPrice;
    const suggestedAmount = Math.max(1, referenceAmount - (auction.bidStepAmount || 1));

    this.bidForm.reset({
      assetId: eligible[0].asset.id,
      amount: suggestedAmount,
      notes: ''
    });
    this.bidFormSubmitted.set(false);
    this.clearFeedback();
    this.showBidDialog.set(true);
  }

  closeBid(): void {
    if (this.action() === 'create-bid') return;
    this.showBidDialog.set(false);
    this.bidFormSubmitted.set(false);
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
        notes: value.notes.trim() || undefined
      })
      .pipe(finalize(() => this.action.set(null)))
      .subscribe({
        next: (bid) => {
          this.bids.update((bids) => [bid, ...bids]);
          this.showBidDialog.set(false);
          this.notice.set('Penawaran berhasil dikirim kepada buyer.');
        },
        error: (error) =>
          this.error.set(this.errorMessage(error, 'Penawaran belum berhasil dikirim.'))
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
          this.error.set(this.errorMessage(error, 'Penawaran belum dapat ditarik.'))
      });
  }

  matchesFor(auction: Auction | null): SellerAssetMatch[] {
    const request = auction?.serviceRequest;
    if (!request) return [];

    return this.assets()
      .map((asset) =>
        evaluateSellerAssetMatch(asset, request, this.availabilityByAsset()[asset.id] || [])
      )
      .sort((left, right) => Number(right.eligible) - Number(left.eligible));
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
      REJECTED: 'Tidak dipilih'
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
          catchError(() => of([asset.id, []] as const))
        )
      )
    ).pipe(map((entries) => Object.fromEntries(entries)));
  }

  private firstAuctionId(auctions: PageResult<Auction>['items']): string | null {
    return [...auctions].sort(
      (left, right) => new Date(left.endAt).getTime() - new Date(right.endAt).getTime()
    )[0]?.id || null;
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
