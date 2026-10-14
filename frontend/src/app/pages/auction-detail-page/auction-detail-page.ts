import { DatePipe, DecimalPipe } from '@angular/common';
import {
  Component,
  DestroyRef,
  ElementRef,
  OnInit,
  computed,
  effect,
  inject,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import {
  LucideAlertCircle,
  LucideArrowLeft,
  LucideArrowRight,
  LucideBadgeCheck,
  LucideBadgeDollarSign,
  LucideBoxes,
  LucideCheck,
  LucideCheckCircle2,
  LucideFileText,
  LucideGavel,
  LucideMapPin,
  LucideRefreshCw,
  LucideRoute,
  LucideSend,
  LucideShieldCheck,
  LucideTrophy,
  LucideUndo2,
  LucideUserRound,
  LucideXCircle,
  LucideX,
} from '@lucide/angular';
import { Observable, finalize, forkJoin, interval, map, of, switchMap } from 'rxjs';
import { DateTimeField } from '../../shared/date-time-field/date-time-field';

import { MarketApiService } from '../../core/market-api.service';
import {
  Asset,
  Auction,
  Availability,
  Bid,
  Notification,
  RequestedAttributeValue,
} from '../../core/models';
import { NotificationRealtimeService } from '../../core/notification-realtime.service';
import { SellerApiService } from '../../core/seller-api.service';
import { SessionService } from '../../core/session.service';
import { WorkspaceStoreService } from '../../core/workspace-store.service';
import {
  SellerAssetMatch,
  evaluateSellerAssetMatch,
} from '../seller-requests-page/seller-request-match';

interface SellerSupply {
  assets: Asset[];
  availabilityByAsset: Record<string, Availability[]>;
}

interface AuctionRoomData extends SellerSupply {
  auction: Auction;
  bids: Bid[];
}

@Component({
  selector: 'app-auction-detail-page',
  imports: [
    DatePipe,
    DecimalPipe,
    ReactiveFormsModule,
    RouterLink,
    LucideAlertCircle,
    LucideArrowLeft,
    LucideArrowRight,
    LucideBadgeCheck,
    LucideBadgeDollarSign,
    LucideBoxes,
    LucideCheck,
    LucideCheckCircle2,
    LucideFileText,
    LucideGavel,
    LucideMapPin,
    LucideRefreshCw,
    LucideRoute,
    LucideSend,
    LucideShieldCheck,
    LucideTrophy,
    LucideUndo2,
    LucideUserRound,
    LucideXCircle,
    LucideX,
    DateTimeField,
  ],
  templateUrl: './auction-detail-page.html',
  styleUrls: ['./auction-detail-page.scss', './auction-offer.scss'],
})
export class AuctionDetailPage implements OnInit {
  private readonly route = inject(ActivatedRoute);
  private readonly fb = inject(FormBuilder);
  private readonly marketApi = inject(MarketApiService);
  private readonly sellerApi = inject(SellerApiService);
  private readonly notificationRealtime = inject(NotificationRealtimeService);
  private readonly destroyRef = inject(DestroyRef);

  readonly session = inject(SessionService);
  readonly store = inject(WorkspaceStoreService);
  readonly auctionId =
    this.route.snapshot.paramMap.get('id') || this.route.snapshot.paramMap.get('auctionId') || '';
  readonly bidDialog = viewChild<ElementRef<HTMLDialogElement>>('bidDialog');
  readonly detailTab = signal<'SUMMARY' | 'SPECIFICATIONS'>('SUMMARY');
  private bidRouteOpened = false;
  readonly auction = signal<Auction | null>(null);
  readonly bids = signal<Bid[]>([]);
  readonly assets = signal<Asset[]>([]);
  readonly availabilityByAsset = signal<Record<string, Availability[]>>({});
  readonly loading = signal(true);
  readonly loadFailed = signal(false);
  readonly action = signal<string | null>(null);
  readonly error = signal<string | null>(null);
  readonly notice = signal<string | null>(null);
  readonly now = signal(Date.now());
  readonly showBidForm = signal(false);
  readonly bidFormSubmitted = signal(false);
  readonly winnerConfirmationId = signal<string | null>(null);
  readonly withdrawConfirmationId = signal<string | null>(null);
  readonly cancelConfirmation = signal(false);

  private loadSequence = 0;
  private wasConnected = false;

  readonly bidForm = this.fb.nonNullable.group({
    assetId: ['', Validators.required],
    amount: [0, [Validators.required, Validators.min(1)]],
    notes: ['', [Validators.maxLength(1000)]],
    alternativeTime: [false],
    offeredStartAt: [''],
    offeredEndAt: [''],
    confirmed: [false, Validators.requiredTrue],
  });
  readonly bidDraft = toSignal(this.bidForm.valueChanges, {
    initialValue: this.bidForm.getRawValue(),
  });
  readonly selectedMatch = computed(
    () =>
      this.eligibleMatches().find((match) => match.asset.id === this.bidDraft().assetId) || null,
  );
  readonly needsSpecReview = computed(() =>
    Boolean(this.selectedMatch() && !this.selectedMatch()!.specificationsMatch),
  );

  readonly request = computed(() => this.auction()?.serviceRequest || null);
  readonly isReverseAuction = computed(() => this.auction()?.auctionType === 'REVERSE');
  readonly isBuyerOwner = computed(() => {
    const auction = this.auction();
    return Boolean(
      auction && this.session.hasRole('BUYER') && auction.creatorId === this.session.user().id,
    );
  });
  readonly isSeller = computed(
    () => this.session.hasRole('VENDOR') && this.auction()?.creatorId !== this.session.user().id,
  );
  readonly sortedBids = computed(() =>
    [...this.bids()].sort((left, right) => {
      const rank: Record<Bid['status'], number> = {
        WINNING: 0,
        ACTIVE: 1,
        WITHDRAWN: 2,
        REJECTED: 3,
      };
      return (
        rank[left.status] - rank[right.status] ||
        left.amount - right.amount ||
        new Date(left.submittedAt).getTime() - new Date(right.submittedAt).getTime()
      );
    }),
  );
  readonly activeBids = computed(() => this.sortedBids().filter((bid) => bid.status === 'ACTIVE'));
  readonly winningBid = computed(
    () => this.sortedBids().find((bid) => bid.status === 'WINNING') || null,
  );
  readonly bestBid = computed(
    () => this.sortedBids().find((bid) => ['WINNING', 'ACTIVE'].includes(bid.status)) || null,
  );
  readonly ownActiveBids = computed(() =>
    this.activeBids().filter((bid) => bid.bidderId === this.session.user().id),
  );
  readonly sellerMatches = computed<SellerAssetMatch[]>(() => {
    const request = this.request();
    if (!request) return [];

    return this.assets()
      .map((asset) =>
        evaluateSellerAssetMatch(asset, request, this.availabilityByAsset()[asset.id] || []),
      )
      .sort((left, right) => Number(right.eligible) - Number(left.eligible));
  });
  readonly eligibleMatches = computed(() => this.sellerMatches().filter((match) => match.eligible));
  readonly canSubmitBid = computed(() => {
    const auction = this.auction();
    return Boolean(
      auction && this.isSeller() && this.isReverseAuction() && this.acceptingBids(auction),
    );
  });
  readonly canSelectWinner = computed(() => {
    const auction = this.auction();
    return Boolean(
      auction &&
      this.isBuyerOwner() &&
      this.isReverseAuction() &&
      auction.status === 'OPEN' &&
      new Date(auction.startAt).getTime() <= this.now() &&
      this.activeBids().length > 0,
    );
  });
  readonly clock = computed(() => this.clockDisplay(this.auction(), this.now()));
  readonly workflowStage = computed(() => {
    const auction = this.auction();
    if (!auction) return 1;
    if (auction.order) return 4;
    if (this.winningBid()) return 3;
    if (['SCHEDULED', 'OPEN', 'CLOSED'].includes(auction.status)) return 2;
    return 1;
  });
  readonly backRoute = computed(() => {
    const auction = this.auction();
    if (this.isBuyerOwner() && auction?.serviceRequestId) {
      return `/buyer/requests/${auction.serviceRequestId}`;
    }
    return this.isSeller() ? '/seller/requests' : '/auctions';
  });

  constructor() {
    effect(() => {
      if (
        this.bidDialog() &&
        !this.loading() &&
        this.route.snapshot.data['pageMode'] === 'BID' &&
        !this.bidRouteOpened
      ) {
        this.bidRouteOpened = true;
        untracked(() => this.openBid());
      }
    });
    interval(1000)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => this.now.set(Date.now()));

    effect(() => {
      const notification = this.notificationRealtime.latestNotification();
      const auction = this.auction();

      if (
        !notification ||
        !auction ||
        this.session.mode() !== 'api' ||
        !this.notificationAffectsRoom(notification, auction.id)
      ) {
        return;
      }

      this.load(true);
    });

    effect(() => {
      const connected = this.notificationRealtime.connected();
      const shouldCatchUp = connected && !this.wasConnected && Boolean(this.auction());
      this.wasConnected = connected;

      if (shouldCatchUp && this.session.mode() === 'api') {
        this.load(true);
      }
    });
  }

  ngOnInit(): void {
    this.load();
  }

  load(silent = false): void {
    if (!this.auctionId) {
      this.loading.set(false);
      this.error.set('Referensi lelang tidak valid.');
      return;
    }

    if (this.session.mode() === 'demo') {
      this.loadDemo();
      return;
    }

    const sequence = ++this.loadSequence;
    if (!silent) {
      this.loading.set(true);
      this.loadFailed.set(false);
    }
    this.clearFeedback();

    this.marketApi
      .getAuction(this.auctionId)
      .pipe(
        switchMap((auction) =>
          forkJoin({
            auction: of(auction),
            bids: this.marketApi.listAllAuctionBids(auction.id),
            supply: this.shouldLoadSellerSupply(auction)
              ? this.loadSellerSupply(auction)
              : of({ assets: [], availabilityByAsset: {} }),
          }),
        ),
        map(({ auction, bids, supply }) => ({ auction, bids, ...supply })),
        finalize(() => {
          if (sequence === this.loadSequence) this.loading.set(false);
        }),
      )
      .subscribe({
        next: (room) => {
          if (sequence !== this.loadSequence) return;
          this.applyRoom(room);
        },
        error: (error) => {
          if (sequence !== this.loadSequence) return;
          if (!silent || !this.auction()) {
            this.auction.set(null);
            this.bids.set([]);
            this.assets.set([]);
            this.availabilityByAsset.set({});
            this.loadFailed.set(true);
          }
          this.error.set(this.errorMessage(error, 'Detail lelang belum dapat dimuat.'));
        },
      });
  }

  openBid(): void {
    const auction = this.auction();
    if (!auction || !this.canSubmitBid()) {
      this.error.set('Lelang ini tidak sedang menerima penawaran.');
      return;
    }

    const eligible = this.eligibleMatches();
    if (eligible.length === 0) {
      this.error.set(
        'Anda memerlukan listing aktif pada kategori kebutuhan ini untuk mengajukan penawaran.',
      );
      return;
    }

    const referenceAmount = this.ownActiveBids()[0]?.amount || auction.startingPrice;
    this.bidForm.controls.amount.setValidators([
      Validators.required,
      Validators.min(1),
      Validators.max(auction.startingPrice),
    ]);
    this.bidForm.reset({
      assetId: eligible[0].asset.id,
      amount: referenceAmount,
      notes: '',
      alternativeTime: false,
      offeredStartAt: this.localTime(this.request()?.startAt),
      offeredEndAt: this.localTime(this.request()?.endAt),
      confirmed: false,
    });
    this.bidFormSubmitted.set(false);
    this.clearFeedback();
    this.showBidForm.set(true);
    this.bidDialog()?.nativeElement.showModal();
  }

  closeBid(): void {
    if (this.action() !== 'SUBMIT_BID') {
      this.showBidForm.set(false);
      this.bidFormSubmitted.set(false);
      this.bidDialog()?.nativeElement.close();
    }
  }

  submitBid(): void {
    const auction = this.auction();
    this.bidFormSubmitted.set(true);
    this.bidForm.markAllAsTouched();

    if (!auction || !this.canSubmitBid() || this.bidForm.invalid || this.action()) return;

    const value = this.bidForm.getRawValue();
    const selectedMatch = this.eligibleMatches().find((match) => match.asset.id === value.assetId);
    if (!selectedMatch) {
      this.error.set('Listing yang dipilih tidak lagi memenuhi kebutuhan buyer.');
      return;
    }

    if (
      value.alternativeTime &&
      (!value.offeredStartAt || !value.offeredEndAt || value.offeredEndAt <= value.offeredStartAt)
    ) {
      this.error.set('Lengkapi waktu alternatif. Waktu selesai harus setelah waktu mulai.');
      return;
    }

    if (this.session.mode() === 'demo') {
      const created = this.store.createBid(this.session.user(), {
        auctionId: auction.id,
        amount: value.amount,
        currency: auction.currency,
        notes: value.notes.trim() || undefined,
      });
      if (!created) {
        this.error.set('Penawaran demo tidak memenuhi aturan harga lelang.');
        return;
      }
      this.bids.update((items) => [
        { ...created, assetId: selectedMatch.asset.id, asset: selectedMatch.asset },
        ...items,
      ]);
      this.showBidForm.set(false);
      this.bidDialog()?.nativeElement.close();
      this.notice.set('Penawaran demo berhasil dikirim.');
      return;
    }

    this.action.set('SUBMIT_BID');
    this.clearFeedback();
    this.marketApi
      .createBid({
        auctionId: auction.id,
        assetId: selectedMatch.asset.id,
        amount: value.amount,
        currency: auction.currency,
        notes: value.notes.trim() || undefined,
        ...(value.alternativeTime
          ? {
              offeredStartAt: new Date(value.offeredStartAt + ':00+07:00').toISOString(),
              offeredEndAt: new Date(value.offeredEndAt + ':00+07:00').toISOString(),
            }
          : {}),
      })
      .pipe(finalize(() => this.action.set(null)))
      .subscribe({
        next: (bid) => {
          this.bids.update((items) => [bid, ...items]);
          this.showBidForm.set(false);
          this.bidDialog()?.nativeElement.close();
          this.notice.set('Penawaran berhasil dikirim kepada buyer.');
        },
        error: (error) =>
          this.error.set(this.errorMessage(error, 'Penawaran belum berhasil dikirim.')),
      });
  }

  requestWinner(bidId: string): void {
    this.winnerConfirmationId.set(bidId);
    this.clearFeedback();
  }

  selectWinner(bid: Bid): void {
    const auction = this.auction();
    if (!auction || bid.status !== 'ACTIVE' || !this.canSelectWinner() || this.action()) {
      return;
    }

    if (this.session.mode() === 'demo') {
      if (this.activeBids()[0]?.id !== bid.id) {
        this.error.set('Mode demo hanya dapat memilih penawaran terbaik.');
        return;
      }
      this.store.closeAuction(auction.id);
      this.loadDemo();
      this.notice.set('Seller demo terpilih dan pesanan dibuat.');
      return;
    }

    this.action.set(`SELECT_WINNER:${bid.id}`);
    this.clearFeedback();
    this.marketApi
      .selectAuctionWinner(auction.id, bid.id)
      .pipe(finalize(() => this.action.set(null)))
      .subscribe({
        next: (updated) => {
          this.auction.set(updated);
          this.bids.update((items) =>
            items.map((item) => ({
              ...item,
              status:
                item.id === bid.id
                  ? 'WINNING'
                  : item.status === 'ACTIVE'
                    ? 'REJECTED'
                    : item.status,
            })),
          );
          this.winnerConfirmationId.set(null);
          this.notice.set('Seller terpilih. Pesanan dibuat dan menunggu pembayaran.');
        },
        error: (error) => this.error.set(this.errorMessage(error, 'Pemenang belum dapat dipilih.')),
      });
  }

  requestWithdraw(bidId: string): void {
    this.withdrawConfirmationId.set(bidId);
    this.clearFeedback();
  }

  withdrawBid(bid: Bid): void {
    if (bid.status !== 'ACTIVE' || this.action()) return;

    if (this.session.mode() === 'demo') {
      if (!this.store.withdrawBid(bid.id, this.session.user())) {
        this.error.set('Penawaran demo belum dapat ditarik.');
        return;
      }
      this.bids.update((items) =>
        items.map((item) =>
          item.id === bid.id
            ? { ...item, status: 'WITHDRAWN', withdrawnAt: new Date().toISOString() }
            : item,
        ),
      );
      this.withdrawConfirmationId.set(null);
      this.notice.set('Penawaran demo telah ditarik.');
      return;
    }

    this.action.set(`WITHDRAW_BID:${bid.id}`);
    this.clearFeedback();
    this.marketApi
      .withdrawBid(bid.id)
      .pipe(finalize(() => this.action.set(null)))
      .subscribe({
        next: (updated) => {
          this.bids.update((items) =>
            items.map((item) => (item.id === updated.id ? updated : item)),
          );
          this.withdrawConfirmationId.set(null);
          this.notice.set('Penawaran telah ditarik.');
        },
        error: (error) =>
          this.error.set(this.errorMessage(error, 'Penawaran belum dapat ditarik.')),
      });
  }

  publishAuction(): void {
    const auction = this.auction();
    if (!auction || !this.isBuyerOwner() || auction.status !== 'DRAFT' || this.action()) {
      return;
    }

    if (this.session.mode() === 'demo') {
      this.store.publishAuction(auction.id);
      this.loadDemo();
      this.notice.set('Lelang demo sudah diterbitkan.');
      return;
    }

    this.action.set('PUBLISH_AUCTION');
    this.clearFeedback();
    this.marketApi
      .publishAuction(auction.id)
      .pipe(finalize(() => this.action.set(null)))
      .subscribe({
        next: (updated) => {
          this.auction.set(updated);
          this.notice.set(
            updated.status === 'OPEN'
              ? 'Lelang dibuka dan mulai menerima penawaran.'
              : 'Lelang dijadwalkan dan akan dibuka otomatis.',
          );
        },
        error: (error) =>
          this.error.set(this.errorMessage(error, 'Lelang belum dapat diterbitkan.')),
      });
  }

  cancelAuction(): void {
    const auction = this.auction();
    if (
      !auction ||
      !this.isBuyerOwner() ||
      !['DRAFT', 'SCHEDULED', 'OPEN'].includes(auction.status) ||
      this.action()
    ) {
      return;
    }

    if (this.session.mode() === 'demo') {
      this.store.cancelAuction(auction.id);
      this.loadDemo();
      this.notice.set('Lelang demo dibatalkan.');
      return;
    }

    this.action.set('CANCEL_AUCTION');
    this.clearFeedback();
    this.marketApi
      .cancelAuction(auction.id)
      .pipe(finalize(() => this.action.set(null)))
      .subscribe({
        next: (updated) => {
          this.auction.set(updated);
          this.cancelConfirmation.set(false);
          this.notice.set('Lelang dibatalkan. Kebutuhan dapat dijadwalkan ulang.');
        },
        error: (error) =>
          this.error.set(this.errorMessage(error, 'Lelang belum dapat dibatalkan.')),
      });
  }

  acceptingBids(auction: Auction): boolean {
    const now = this.now();
    return (
      auction.status === 'OPEN' &&
      new Date(auction.startAt).getTime() <= now &&
      new Date(auction.endAt).getTime() > now
    );
  }

  auctionStatusLabel(auction: Auction): string {
    if (auction.status === 'OPEN' && new Date(auction.endAt).getTime() <= this.now()) {
      return 'Menunggu keputusan';
    }

    const labels: Record<Auction['status'], string> = {
      DRAFT: 'Draft',
      SCHEDULED: 'Terjadwal',
      OPEN: 'Menerima penawaran',
      CLOSED: 'Ditutup',
      CANCELLED: 'Dibatalkan',
    };
    return labels[auction.status];
  }

  shortReference(reference: string): string {
    return reference.length > 12 ? reference.slice(-8).toUpperCase() : reference.toUpperCase();
  }

  bidStatusLabel(status: Bid['status']): string {
    const labels: Record<Bid['status'], string> = {
      ACTIVE: 'Aktif',
      WINNING: 'Terpilih',
      WITHDRAWN: 'Ditarik',
      REJECTED: 'Tidak dipilih',
    };
    return labels[status];
  }

  attributeDisplay(attribute: RequestedAttributeValue): string {
    const value = attribute.value;
    if (typeof value === 'boolean') return value ? 'Ya' : 'Tidak';
    if (value && typeof value === 'object') return JSON.stringify(value);
    const labels: Record<string, string> = {
      STANDARD: 'Standar',
      SECURE: 'Aman',
      PRIORITY: 'Prioritas',
      NEW: 'Baru',
      GOOD: 'Baik',
      FAIR: 'Cukup',
    };
    return labels[String(value)] || this.displayValue(value);
  }

  displayValue(value: unknown): string {
    if (value === null || value === undefined) return 'Belum dicantumkan';
    if (typeof value === 'boolean') return value ? 'Ya' : 'Tidak';
    return String(value).replaceAll('_', ' ');
  }

  listingValue(attributeId: string): string {
    return this.displayValue(
      this.selectedMatch()?.asset.attributeValues?.find(
        (item) => item.categoryAttributeId === attributeId,
      )?.value,
    );
  }

  hasDifferences(bid: Bid): boolean {
    return Boolean(bid.offerSnapshot?.attributes.some((item) => item.needsReview));
  }

  alternativeSchedule(bid: Bid): boolean {
    const request = this.request();
    return Boolean(
      request &&
      bid.offeredStartAt &&
      bid.offeredEndAt &&
      (new Date(bid.offeredStartAt).getTime() !== new Date(request.startAt).getTime() ||
        new Date(bid.offeredEndAt).getTime() !== new Date(request.endAt).getTime()),
    );
  }

  orderStatusLabel(status: string): string {
    return (
      (
        {
          PENDING_PAYMENT: 'Menunggu pembayaran',
          CONFIRMED: 'Pembayaran dikonfirmasi',
          COMPLETED: 'Selesai',
          CANCELLED: 'Dibatalkan',
        } as Record<string, string>
      )[status] || status
    );
  }

  private localTime(value?: string): string {
    if (!value) return '';
    return new Date(new Date(value).getTime() + 7 * 3600000).toISOString().slice(0, 16);
  }

  savingsFromBudget(bid: Bid): number | null {
    const budget = this.request()?.maxBudget;
    return budget === null || budget === undefined ? null : budget - bid.amount;
  }

  private loadSellerSupply(auction: Auction): Observable<SellerSupply> {
    return this.sellerApi
      .listMyListings({
        status: 'ACTIVE',
        categoryId: auction.serviceRequest?.categoryId || undefined,
        limit: 100,
      })
      .pipe(
        switchMap((result) => {
          const assets = result.items;
          if (assets.length === 0) {
            return of({ assets, availabilityByAsset: {} });
          }

          return forkJoin(
            assets.map((asset) =>
              this.sellerApi
                .listAvailableSlots(asset.id)
                .pipe(map((availability) => [asset.id, availability] as const)),
            ),
          ).pipe(
            map((entries) => ({
              assets,
              availabilityByAsset: Object.fromEntries(entries),
            })),
          );
        }),
      );
  }

  private shouldLoadSellerSupply(auction: Auction): boolean {
    return (
      this.session.hasRole('VENDOR') &&
      auction.auctionType === 'REVERSE' &&
      auction.creatorId !== this.session.user().id
    );
  }

  private loadDemo(): void {
    const source = this.store.auctions().find((auction) => auction.id === this.auctionId);
    if (!source) {
      this.auction.set(null);
      this.loading.set(false);
      this.error.set('Lelang demo tidak ditemukan.');
      return;
    }

    const request =
      source.serviceRequest ||
      this.store.serviceRequests().find((item) => item.id === source.serviceRequestId) ||
      null;
    const order =
      source.order || this.store.orders().find((item) => item.auctionId === source.id) || null;
    const auction = { ...source, serviceRequest: request, order };
    const user = this.session.user();
    const allBids = this.store.bidsForAuction(source.id);

    this.auction.set(auction);
    this.bids.set(
      source.creatorId === user.id ? allBids : allBids.filter((bid) => bid.bidderId === user.id),
    );
    const assets = this.store
      .assets()
      .filter((asset) => asset.ownerId === user.id && asset.status === 'ACTIVE');
    this.assets.set(assets);
    this.availabilityByAsset.set(
      Object.fromEntries(
        assets.map((asset) => [
          asset.id,
          this.store.availabilities().filter((slot) => slot.assetId === asset.id),
        ]),
      ),
    );
    this.loading.set(false);
  }

  private applyRoom(room: AuctionRoomData): void {
    this.auction.set(room.auction);
    this.bids.set(room.bids);
    this.assets.set(room.assets);
    this.availabilityByAsset.set(room.availabilityByAsset);
  }

  private clockDisplay(
    auction: Auction | null,
    now: number,
  ): { label: string; value: string; tone: 'neutral' | 'live' | 'closed' } {
    if (!auction) return { label: 'Status', value: '-', tone: 'neutral' };
    if (auction.status === 'CANCELLED') {
      return { label: 'Status lelang', value: 'Dibatalkan', tone: 'closed' };
    }
    if (auction.status === 'CLOSED') {
      return { label: 'Status lelang', value: 'Sudah ditutup', tone: 'closed' };
    }
    if (auction.status === 'DRAFT') {
      return { label: 'Status lelang', value: 'Belum diterbitkan', tone: 'neutral' };
    }

    const startsAt = new Date(auction.startAt).getTime();
    const endsAt = new Date(auction.endAt).getTime();
    if (now < startsAt) {
      return {
        label: 'Mulai dalam',
        value: this.durationLabel(startsAt - now),
        tone: 'neutral',
      };
    }
    if (now < endsAt) {
      return {
        label: 'Berakhir dalam',
        value: this.durationLabel(endsAt - now),
        tone: 'live',
      };
    }
    return { label: 'Periode penawaran', value: 'Sudah berakhir', tone: 'closed' };
  }

  private durationLabel(milliseconds: number): string {
    const totalSeconds = Math.max(0, Math.floor(milliseconds / 1000));
    const days = Math.floor(totalSeconds / 86_400);
    const hours = Math.floor((totalSeconds % 86_400) / 3_600);
    const minutes = Math.floor((totalSeconds % 3_600) / 60);
    const seconds = totalSeconds % 60;
    const time = [hours, minutes, seconds].map((value) => String(value).padStart(2, '0')).join(':');
    return days > 0 ? `${days} hari ${time}` : time;
  }

  private notificationAffectsRoom(notification: Notification, auctionId: string): boolean {
    if (notification.referenceType === 'AUCTION' && notification.referenceId === auctionId) {
      return true;
    }

    return (
      notification.referenceType === 'BID' &&
      ['BID_SUBMITTED', 'BID_WITHDRAWN'].includes(notification.type)
    );
  }

  private clearFeedback(): void {
    this.notice.set(null);
    this.error.set(null);
  }

  private errorMessage(error: unknown, fallback: string): string {
    const response = error as { error?: { message?: string } };
    return response?.error?.message || fallback;
  }
}
