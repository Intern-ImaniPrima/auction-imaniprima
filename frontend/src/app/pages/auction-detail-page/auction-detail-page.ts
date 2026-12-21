import { DOCUMENT, DatePipe } from '@angular/common';
import { isNoPreference } from '../../core/request-preference';
import { MemberActions } from '../../shared/member-actions/member-actions';
import { RequestReferenceGallery } from '../../shared/request-reference-gallery/request-reference-gallery';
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
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { ReverseBidDraftService } from '../../core/reverse-bid-draft.service';
import {
  nextWibMinute,
  parseWibDateTime,
  shiftWibMinute,
  wibDateTime,
} from '../../core/wib-date-time';
import { operatingRangeAllowed } from '../../core/operating-hours';
import { shortReference } from '../../core/order-display';
import { referenceSchedulePrice, serviceDurationLabel } from '../../core/service-pricing';
import { quantityRangeLabel } from '../../core/rental-capacity';
import { AppIcon } from '../../shared/icon/icon';
import {
  EMPTY,
  Observable,
  catchError,
  distinctUntilChanged,
  exhaustMap,
  filter,
  finalize,
  forkJoin,
  fromEvent,
  interval,
  map,
  of,
  switchMap,
} from 'rxjs';
import { DateTimeField } from '../../shared/date-time-field/date-time-field';
import { attributeOptionLabel } from '../../core/category-attributes';

import { MarketApiService } from '../../core/market-api.service';
import {
  AllocationPreview,
  AllocationSelection,
  Asset,
  Auction,
  Availability,
  Bid,
  BidPriceBasis,
  Notification,
  RequestedAttributeValue,
} from '../../core/models';
import { NotificationRealtimeService } from '../../core/notification-realtime.service';
import { SellerApiService } from '../../core/seller-api.service';
import { SessionService } from '../../core/session.service';
import {
  SellerAssetMatch,
  evaluateSellerAssetMatch,
} from '../seller-requests-page/seller-request-match';

import { AppFeedback } from '../../shared/feedback/feedback';
import { MoneyInputDirective } from '../../shared/money-input.directive';
import { MoneyPipe } from '../../shared/money.pipe';
import { Spinner } from '../../shared/spinner/spinner';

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
    RequestReferenceGallery,
    Spinner,
    MoneyInputDirective,
    MoneyPipe,
    MemberActions,
    DatePipe,

    ReactiveFormsModule,
    RouterLink,
    AppIcon,
    DateTimeField,
    AppFeedback,
  ],
  templateUrl: './auction-detail-page.html',
  styleUrls: ['./auction-detail-page.scss', './auction-offer.scss'],
})
export class AuctionDetailPage implements OnInit {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly savedDrafts = inject(ReverseBidDraftService);
  private readonly fb = inject(FormBuilder);
  private readonly marketApi = inject(MarketApiService);
  private readonly sellerApi = inject(SellerApiService);
  private readonly notificationRealtime = inject(NotificationRealtimeService);
  private readonly destroyRef = inject(DestroyRef);

  readonly session = inject(SessionService);
  auctionId =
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
    amount: this.fb.control<number | null>(null, [Validators.required, Validators.min(1)]),
    quantity: [1, [Validators.required, Validators.min(1), Validators.pattern(/^\d+$/)]],
    priceBasis: ['FIXED_PACKAGE' as BidPriceBasis],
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
  readonly blocksSpecMismatch = computed(
    () => !!this.request()?.requireMatchingSpecs && this.needsSpecReview(),
  );
  readonly offeredSchedule = computed(() => {
    const draft = this.bidDraft();
    return {
      startAt: draft.alternativeTime
        ? parseWibDateTime(draft.offeredStartAt || '').getTime()
        : Date.parse(this.request()?.startAt || ''),
      endAt: draft.alternativeTime
        ? parseWibDateTime(draft.offeredEndAt || '').getTime()
        : Date.parse(this.request()?.endAt || ''),
    };
  });
  readonly offerDuration = computed(() =>
    serviceDurationLabel(this.offeredSchedule().startAt, this.offeredSchedule().endAt),
  );
  readonly quantityRangeLabel = quantityRangeLabel;
  /** The Buyer allows the units to be split across Sellers and composes the mix itself. */
  readonly multiSeller = computed(() => this.request()?.fulfillmentMode === 'MULTI_SELLER');
  readonly perUnitOffer = computed(
    () => this.multiSeller() && this.bidDraft().priceBasis === 'PER_UNIT',
  );
  readonly offerTotal = computed(() => {
    const draft = this.bidDraft();
    const amount = Number(draft.amount) || 0;
    return this.perUnitOffer() ? amount * Math.max(1, Number(draft.quantity) || 1) : amount;
  });
  /** Units the offer may cover: the buyer's range, capped by the selected listing's stock. */
  readonly quantityBounds = computed(() => {
    const request = this.request();
    // In a multi-Seller request each Seller may cover only part of the need.
    const minimum = this.multiSeller() ? 1 : (request?.quantity ?? 1);
    const requestedMax = request?.maxQuantity ?? request?.quantity ?? 1;
    const stock = this.selectedMatch()?.asset.totalQuantity ?? 1;
    return { minimum, maximum: Math.min(requestedMax, stock), stock };
  });
  readonly quantityError = computed(() => {
    const quantity = Number(this.bidDraft().quantity);
    const { minimum, maximum } = this.quantityBounds();
    if (maximum < minimum) {
      return `Produk ini hanya memiliki ${maximum} unit, sedangkan kebutuhan meminta minimal ${minimum} unit dari satu Seller. Pilih produk dengan stok yang cukup.`;
    }
    if (!Number.isInteger(quantity) || quantity < minimum || quantity > maximum) {
      return minimum === maximum
        ? `Penawaran harus untuk tepat ${minimum} unit.`
        : `Pilih ${minimum} sampai ${maximum} unit.`;
    }
    return null;
  });
  readonly referencePrice = computed(() => {
    const asset = this.selectedMatch()?.asset;
    const price = asset?.metadata?.['rentalPricing'] as
      { unitPriceAmount?: number; currency?: string } | undefined;
    if (price?.currency && price.currency !== this.auction()?.currency) return null;
    return referenceSchedulePrice(
      asset?.defaultPriceAmount ?? price?.unitPriceAmount,
      asset?.category?.durationUnit || this.request()?.category?.durationUnit,
      this.offeredSchedule().startAt,
      this.offeredSchedule().endAt,
      Math.max(1, Number(this.bidDraft().quantity) || 1),
    );
  });
  readonly referenceExceedsBudget = computed(
    () => (this.referencePrice()?.amount || 0) > (this.auction()?.startingPrice || 0),
  );

  useReferencePrice(): void {
    const price = this.referencePrice();
    if (!price || this.referenceExceedsBudget() || this.scheduleError() || this.action()) return;
    this.bidForm.controls.amount.setValue(
      this.perUnitOffer() ? Math.round(price.amount / price.quantity) : price.amount,
    );
    this.bidForm.controls.confirmed.setValue(false);
  }

  bidDuration(bid: Bid): string {
    return serviceDurationLabel(
      bid.offeredStartAt || this.request()?.startAt,
      bid.offeredEndAt || this.request()?.endAt,
    );
  }
  readonly serviceStartMin = computed(() => {
    const deadline = Date.parse(this.auction()?.endAt || '');
    return wibDateTime(
      Math.max(
        Math.ceil(deadline / 60000) * 60000,
        parseWibDateTime(nextWibMinute(this.now())).getTime(),
      ),
    );
  });
  readonly serviceEndMin = computed(() => shiftWibMinute(this.bidDraft().offeredStartAt || ''));
  readonly scheduleError = computed(() => {
    const { startAt, endAt } = this.offeredSchedule();
    if (!Number.isFinite(startAt) || !Number.isFinite(endAt))
      return 'Lengkapi tanggal, jam, dan menit layanan.';
    if (endAt <= startAt) return 'Waktu selesai harus setelah waktu mulai.';
    if (startAt <= this.now()) return 'Jadwal layanan harus dimulai di masa mendatang.';
    if (startAt < Date.parse(this.auction()?.endAt || ''))
      return 'Layanan tidak boleh dimulai sebelum batas akhir penawaran.';
    const match = this.selectedMatch();
    if (!match) return null;
    const slots = this.availabilityByAsset()[match.asset.id] || [];
    const overlapping = slots.filter(
      (slot) => Date.parse(slot.startAt) < endAt && Date.parse(slot.endAt) > startAt,
    );
    const pooled = (match.asset.totalQuantity ?? 1) > 1 || match.asset.sharedInventory;
    if (
      overlapping.some(
        (slot) => slot.status === 'BLOCKED' || (!pooled && slot.status === 'RESERVED'),
      )
    )
      return 'Produk sudah dipesan atau diblokir pada jadwal ini. Pilih produk atau waktu lain.';
    if (
      overlapping.some(
        (slot) =>
          slot.status === 'AVAILABLE' &&
          !operatingRangeAllowed(
            {
              ...slot,
              startAt: new Date(startAt).toISOString(),
              endAt: new Date(endAt).toISOString(),
            },
            new Date(startAt),
            new Date(endAt),
          ),
      )
    )
      return 'Jadwal berada di luar jam operasional aset. Pilih satu sesi operasional yang tersedia.';
    return null;
  });

  readonly request = computed(() => this.auction()?.serviceRequest || null);
  readonly isReverseAuction = computed(() => this.auction()?.auctionType === 'REVERSE');
  readonly isAdmin = computed(() => this.session.hasRole('ADMIN'));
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
  /** The Seller's active offer for the listing selected in the form; a new submission replaces it. */
  readonly revisedOffer = computed(() => {
    const assetId = this.selectedMatch()?.asset.id;
    return assetId ? this.ownActiveBids().find((bid) => bid.assetId === assetId) || null : null;
  });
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
  // Older requests may lack a category; the backend rejects bids on them until the Buyer fixes it.
  readonly requestNeedsCategory = computed(
    () => this.isReverseAuction() && Boolean(this.request()) && !this.request()?.categoryId,
  );
  readonly canSubmitBid = computed(() => {
    const auction = this.auction();
    return Boolean(
      auction &&
      this.isSeller() &&
      this.isReverseAuction() &&
      !this.requestNeedsCategory() &&
      this.acceptingBids(auction),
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
  readonly clock = computed(() => {
    const auction = this.auction();
    const winner = this.winningBid();
    // Once a Seller is chosen the header badge already says "Ditutup"; the card names the outcome.
    if (auction?.status === 'CLOSED' && winner) {
      return {
        label: 'Seller terpilih',
        value: winner.bidder?.name || 'Seller',
        tone: 'closed' as const,
      };
    }
    return this.clockDisplay(auction, this.now());
  });
  readonly workflowStage = computed(() => {
    const auction = this.auction();
    if (!auction) return 1;
    if (auction.order || auction.orderGroup) return 4;
    if (this.winningBid()) return 3;
    if (['SCHEDULED', 'OPEN', 'CLOSED'].includes(auction.status)) return 2;
    return 1;
  });
  readonly backRoute = computed(() => {
    if (this.isAdmin()) return '/admin';
    const auction = this.auction();
    if (this.isBuyerOwner() && auction?.serviceRequestId) {
      return `/buyer/requests/${auction.serviceRequestId}`;
    }
    return this.isSeller() ? '/seller/requests' : '/auctions';
  });

  constructor() {
    const document = inject(DOCUMENT);
    interval(5000)
      .pipe(
        filter(() => {
          const auction = this.auction();
          return (
            document.visibilityState !== 'hidden' &&
            auction?.auctionType === 'REVERSE' &&
            auction.status === 'SCHEDULED' &&
            Date.parse(auction.startAt) <= Date.now() &&
            Date.now() < Date.parse(auction.endAt)
          );
        }),
        exhaustMap(() => this.marketApi.getAuction(this.auctionId).pipe(catchError(() => EMPTY))),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe((updated) => {
        const current = this.auction();
        if (
          current?.id === updated.id &&
          current.status === 'SCHEDULED' &&
          updated.status !== 'SCHEDULED'
        ) {
          this.auction.set(updated);
          this.load(true);
        }
      });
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
    fromEvent(document, 'visibilitychange')
      .pipe(
        filter(() => document.visibilityState !== 'hidden'),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe(() => {
        this.now.set(Date.now());
        const auction = this.auction();
        if (auction?.auctionType === 'REVERSE' && auction.status === 'SCHEDULED') {
          this.load(true);
        }
      });
    interval(1000)
      .pipe(
        filter(() => {
          const auction = this.auction();
          return (
            document.visibilityState !== 'hidden' &&
            Boolean(auction) &&
            (auction?.status === 'OPEN' || auction?.status === 'SCHEDULED')
          );
        }),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe(() => this.now.set(Date.now()));

    effect(() => {
      const notification = this.notificationRealtime.latestNotification();
      // A refresh replaces auction(); it must not become a dependency of the event consumer.
      untracked(() => {
        const auction = this.auction();
        if (!notification || !auction || !this.notificationAffectsRoom(notification, auction.id))
          return;
        this.load(true);
      });
    });

    effect(() => {
      const connected = this.notificationRealtime.connected();
      const shouldCatchUp = connected && !this.wasConnected && Boolean(this.auction());
      this.wasConnected = connected;

      if (shouldCatchUp) {
        this.load(true);
      }
    });
  }

  ngOnInit(): void {
    const paramMap$ = this.route.paramMap;
    if (paramMap$) {
      paramMap$
        .pipe(
          map((params) => params.get('id') || params.get('auctionId') || ''),
          distinctUntilChanged(),
          takeUntilDestroyed(this.destroyRef),
        )
        .subscribe((id) => {
          this.auctionId = id;
          this.load();
        });
      return;
    }
    this.load();
  }

  load(silent = false): void {
    if (!this.auctionId) {
      this.loading.set(false);
      this.error.set('Referensi lelang tidak valid.');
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
      this.error.set(
        this.requestNeedsCategory()
          ? 'Kebutuhan ini belum memiliki kategori. Buyer perlu memperbaikinya sebelum penawaran bisa dikirim.'
          : 'Lelang ini tidak sedang menerima penawaran.',
      );
      return;
    }

    const eligible = this.eligibleMatches();
    // Reopen on the listing the Seller already offered, so the form starts as a revision.
    const current = this.ownActiveBids().find((bid) =>
      eligible.some((match) => match.asset.id === bid.assetId),
    );
    const referenceAmount =
      current?.priceBasis === 'PER_UNIT'
        ? (current.unitOfferAmount ?? null)
        : (current?.amount ?? null);
    this.bidForm.controls.amount.setValidators([
      Validators.required,
      Validators.min(1),
      Validators.max(auction.startingPrice),
    ]);
    this.bidForm.reset({
      assetId: current?.assetId || eligible[0]?.asset.id || '',
      amount: referenceAmount,
      quantity:
        current?.quantity ??
        (this.multiSeller()
          ? Math.min(
              eligible.find((match) => match.asset.id === current?.assetId)?.asset.totalQuantity ??
                eligible[0]?.asset.totalQuantity ??
                1,
              this.request()?.maxQuantity ?? this.request()?.quantity ?? 1,
            )
          : (this.request()?.quantity ?? 1)),
      priceBasis: current?.priceBasis ?? 'FIXED_PACKAGE',
      notes: current?.notes ?? '',
      alternativeTime: Boolean(
        current &&
        ((current.offeredStartAt && current.offeredStartAt !== this.request()?.startAt) ||
          (current.offeredEndAt && current.offeredEndAt !== this.request()?.endAt)),
      ),
      offeredStartAt: this.localTime(current?.offeredStartAt || this.request()?.startAt),
      offeredEndAt: this.localTime(current?.offeredEndAt || this.request()?.endAt),
      confirmed: false,
      ...this.savedDrafts.read(this.auctionId)?.value,
    });
    this.bidFormSubmitted.set(false);
    this.clearFeedback();
    this.showBidForm.set(true);
    this.bidDialog()?.nativeElement.showModal();
  }

  closeBid(): void {
    if (this.action() !== 'SUBMIT_BID') {
      this.savedDrafts.save(
        this.auctionId,
        this.request()?.categoryId || '',
        this.bidForm.getRawValue(),
      );
      this.showBidForm.set(false);
      this.bidFormSubmitted.set(false);
      this.bidDialog()?.nativeElement.close();
    }
  }

  createBidAsset(): void {
    if (!this.canSubmitBid() || this.action()) return;
    this.savedDrafts.save(
      this.auctionId,
      this.request()?.categoryId || '',
      this.bidForm.getRawValue(),
    );
    this.bidDialog()?.nativeElement.close();
    void this.router.navigate(['/assets'], { queryParams: { bidFor: this.auctionId } });
  }

  submitBid(): void {
    const auction = this.auction();
    this.bidFormSubmitted.set(true);
    this.bidForm.markAllAsTouched();

    if (
      !auction ||
      !this.canSubmitBid() ||
      this.bidForm.invalid ||
      this.action() ||
      this.scheduleError() ||
      this.blocksSpecMismatch() ||
      this.quantityError()
    )
      return;

    const value = this.bidForm.getRawValue();
    const selectedMatch = this.eligibleMatches().find((match) => match.asset.id === value.assetId);
    if (!selectedMatch) {
      this.error.set('Produk yang dipilih tidak lagi memenuhi kebutuhan buyer.');
      return;
    }

    if (
      value.alternativeTime &&
      (!value.offeredStartAt || !value.offeredEndAt || value.offeredEndAt <= value.offeredStartAt)
    ) {
      this.error.set('Lengkapi waktu alternatif. Waktu selesai harus setelah waktu mulai.');
      return;
    }

    this.action.set('SUBMIT_BID');
    this.clearFeedback();
    this.marketApi
      .createBid({
        auctionId: auction.id,
        assetId: selectedMatch.asset.id,
        ...(this.perUnitOffer()
          ? { priceBasis: 'PER_UNIT' as const, unitOfferAmount: value.amount ?? 0 }
          : { amount: value.amount ?? 0 }),
        quantity: value.quantity,
        currency: auction.currency,
        notes: value.notes.trim() || undefined,
        ...(value.alternativeTime
          ? {
              offeredStartAt: parseWibDateTime(value.offeredStartAt).toISOString(),
              offeredEndAt: parseWibDateTime(value.offeredEndAt).toISOString(),
            }
          : {}),
      })
      .pipe(finalize(() => this.action.set(null)))
      .subscribe({
        next: (bid) => {
          const revised = new Set(bid.revisedBidIds || []);
          this.savedDrafts.clear(this.auctionId);
          // The server replaced this Seller's previous active offer in the same transaction.
          this.bids.update((items) => [
            bid,
            ...items.map((item) =>
              revised.has(item.id) ? { ...item, status: 'WITHDRAWN' as const } : item,
            ),
          ]);
          this.showBidForm.set(false);
          this.bidDialog()?.nativeElement.close();
          this.notice.set(
            revised.size
              ? 'Penawaran direvisi. Buyer sekarang melihat penawaran terbaru Anda.'
              : 'Penawaran berhasil dikirim kepada buyer.',
          );
          if (this.route.snapshot.data['pageMode'] === 'BID') {
            void this.router.navigate(['/auctions', auction.id], {
              replaceUrl: true,
              queryParams: { offerSent: '1' },
            });
          }
        },
        error: (error) =>
          this.error.set(this.errorMessage(error, 'Penawaran belum berhasil dikirim.')),
      });
  }

  /** bidId -> units the Buyer takes from that offer. */
  readonly allocation = signal<Record<string, number>>({});
  readonly allocationPreview = signal<AllocationPreview | null>(null);
  readonly allocationError = signal<string | null>(null);
  readonly allocationChecking = signal(false);
  private allocationRevision = 0;
  readonly allocationSelections = computed<AllocationSelection[]>(() =>
    Object.entries(this.allocation()).map(([bidId, quantity]) => ({ bidId, quantity })),
  );
  readonly allocatedUnits = computed(() =>
    this.allocationSelections().reduce((sum, entry) => sum + (entry.quantity ?? 0), 0),
  );

  isAllocated(bid: Bid): boolean {
    return bid.id in this.allocation();
  }

  toggleAllocation(bid: Bid, include: boolean): void {
    const next = { ...this.allocation() };
    if (include) next[bid.id] = bid.quantity ?? 1;
    else delete next[bid.id];
    this.allocation.set(next);
    this.refreshAllocationPreview();
  }

  setAllocationQuantity(bid: Bid, value: string | number): void {
    if (!this.isAllocated(bid) || bid.priceBasis !== 'PER_UNIT') return;
    const quantity = Math.min(bid.quantity ?? 1, Math.max(1, Math.floor(Number(value)) || 1));
    this.allocation.update((current) => ({ ...current, [bid.id]: quantity }));
    this.refreshAllocationPreview();
  }

  allocationIssueText(preview: AllocationPreview): string[] {
    return preview.issues.map((issue) => {
      if (issue.code === 'QUANTITY_SHORTAGE')
        return `Kurang ${issue.missingQuantity} unit dari kebutuhan minimum.`;
      if (issue.code === 'QUANTITY_EXCESS')
        return `Lebih ${issue.excessQuantity} unit dari jumlah maksimum.`;
      return `Total melebihi anggaran sebesar ${new Intl.NumberFormat('id-ID').format(issue.excessAmount ?? 0)}.`;
    });
  }

  /** The server prices the mix, checks stock and KYC; the page never computes a payable total. */
  private refreshAllocationPreview(): void {
    const auction = this.auction();
    const selections = this.allocationSelections();
    const revision = ++this.allocationRevision;
    this.allocationError.set(null);
    if (!auction || selections.length === 0) {
      this.allocationPreview.set(null);
      this.allocationChecking.set(false);
      return;
    }
    this.allocationChecking.set(true);
    this.marketApi.previewAllocation(auction.id, selections).subscribe({
      next: (preview) => {
        if (revision !== this.allocationRevision) return;
        this.allocationPreview.set(preview);
        this.allocationChecking.set(false);
      },
      error: (error) => {
        if (revision !== this.allocationRevision) return;
        this.allocationPreview.set(null);
        this.allocationChecking.set(false);
        this.allocationError.set(this.errorMessage(error, 'Alokasi belum dapat dihitung.'));
      },
    });
  }

  confirmAllocation(): void {
    const auction = this.auction();
    const preview = this.allocationPreview();
    if (!auction || !preview?.canConfirm || this.allocationChecking() || this.action()) return;
    this.action.set('CONFIRM_ALLOCATION');
    this.clearFeedback();
    this.marketApi
      .confirmAllocation(auction.id, this.allocationSelections())
      .pipe(finalize(() => this.action.set(null)))
      .subscribe({
        next: (group) => void this.router.navigate(['/orders/groups', group.id]),
        error: (error) => {
          this.allocationError.set(this.errorMessage(error, 'Alokasi belum dapat dikonfirmasi.'));
          this.refreshAllocationPreview();
        },
      });
  }

  requestWinner(bidId: string): void {
    this.winnerConfirmationId.set(bidId);
    this.clearFeedback();
  }

  selectWinner(bid: Bid): void {
    const auction = this.auction();
    if (
      !auction ||
      bid.status !== 'ACTIVE' ||
      !this.canSelectWinner() ||
      !this.bidScheduleFuture(bid) ||
      this.action()
    ) {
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

  bidScheduleFuture(bid: Bid): boolean {
    return Date.parse(bid.offeredStartAt || this.request()?.startAt || '') > this.now();
  }

  requestWithdraw(bidId: string): void {
    this.withdrawConfirmationId.set(bidId);
    this.clearFeedback();
  }

  withdrawBid(bid: Bid): void {
    if (bid.status !== 'ACTIVE' || this.action()) return;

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
      DRAFT: 'Draf',
      SCHEDULED: 'Terjadwal',
      OPEN: 'Menerima penawaran',
      CLOSED: 'Ditutup',
      CANCELLED: 'Dibatalkan',
    };
    return labels[auction.status];
  }

  shortReference(reference: string): string {
    return shortReference(reference);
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
    if (isNoPreference(value)) return 'Tidak ada preferensi';
    if (typeof value === 'boolean') return value ? 'Ya' : 'Tidak';
    if (value && typeof value === 'object') return JSON.stringify(value);
    return attributeOptionLabel(
      String(value ?? 'Belum dicantumkan'),
      attribute.categoryAttribute?.options,
    );
  }

  displayValue(value: unknown, options?: unknown): string {
    if (isNoPreference(value)) return 'Tidak ada preferensi';
    if (value === null || value === undefined) return 'Belum dicantumkan';
    if (typeof value === 'boolean') return value ? 'Ya' : 'Tidak';
    return attributeOptionLabel(String(value), options);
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

  differenceCount(bid: Bid): number {
    return bid.offerSnapshot?.attributes.filter((item) => item.needsReview).length || 0;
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
    return value ? wibDateTime(value) : '';
  }

  savingsFromBudget(bid: Bid): number | null {
    const budget = this.request()?.maxBudget;
    return budget === null || budget === undefined ? null : budget - bid.amount;
  }

  private loadSellerSupply(auction: Auction): Observable<SellerSupply> {
    return this.sellerApi.listBidResources(auction.serviceRequest?.categoryId || undefined).pipe(
      switchMap((assets) => {
        if (assets.length === 0) {
          return of({ assets, availabilityByAsset: {} });
        }

        return forkJoin(
          assets.map((asset) =>
            this.sellerApi
              .listCalendarSlots(asset.id)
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

  private applyRoom(room: AuctionRoomData): void {
    this.auction.set(room.auction);
    this.bids.set(room.bids);
    this.assets.set(room.assets);
    this.availabilityByAsset.set(room.availabilityByAsset);
    if (this.route.snapshot.queryParamMap?.get('offerSent') === '1') {
      this.notice.set(
        'Penawaran berhasil dikirim. Pantau perkembangan dan balasan Buyer di halaman ini.',
      );
    }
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
    // Legacy award notifications point to the new order, which this room has not loaded yet.
    if (
      notification.type === 'AUCTION_WINNER_SELECTED' &&
      ['REVERSE_AUCTION', 'ORDER_GROUP'].includes(notification.referenceType || '')
    )
      return true;
    if (notification.referenceType === 'AUCTION' && notification.referenceId === auctionId) {
      return true;
    }

    if (notification.referenceType === 'AUCTION_ORDER') {
      const auction = this.auction();
      return (
        notification.referenceId === auction?.order?.id ||
        Boolean(
          auction?.orderGroup?.orders?.some((order) => order?.id === notification.referenceId),
        )
      );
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
