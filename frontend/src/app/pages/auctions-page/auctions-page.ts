import { DatePipe, DecimalPipe } from '@angular/common';
import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { RouterLink } from '@angular/router';
import {
  LucideCircleStop,
  LucideGavel,
  LucidePlay,
  LucidePlus,
  LucideRefreshCw,
  LucideSend,
  LucideX,
} from '@lucide/angular';
import { forkJoin } from 'rxjs';

import { MarketApiService } from '../../core/market-api.service';
import { AssetType, Auction, AuctionType, Bid, ServiceRequest } from '../../core/models';
import { SessionService } from '../../core/session.service';
import { WorkspaceStoreService } from '../../core/workspace-store.service';

@Component({
  selector: 'app-auctions-page',
  imports: [
    DatePipe,
    DecimalPipe,
    ReactiveFormsModule,
    RouterLink,
    LucideCircleStop,
    LucideGavel,
    LucidePlay,
    LucidePlus,
    LucideRefreshCw,
    LucideSend,
    LucideX,
  ],
  templateUrl: './auctions-page.html',
  styleUrl: './auctions-page.scss',
})
export class AuctionsPage implements OnInit {
  private readonly fb = inject(FormBuilder);
  private readonly marketApi = inject(MarketApiService);
  readonly session = inject(SessionService);
  readonly store = inject(WorkspaceStoreService);

  readonly apiAuctions = signal<Auction[]>([]);
  readonly apiServiceRequests = signal<ServiceRequest[]>([]);
  readonly apiBids = signal<Bid[]>([]);
  readonly loading = signal(false);
  readonly actionBusy = signal(false);
  readonly notice = signal<string | null>(null);
  readonly error = signal<string | null>(null);
  readonly canCreateForwardAuction = computed(() => this.session.hasRole('VENDOR'));
  readonly canCreateBuyerDemand = computed(() => this.session.hasRole('BUYER'));
  readonly canSubmitMarketBid = computed(
    () => this.session.hasRole('BUYER') || this.session.hasRole('VENDOR'),
  );

  readonly availableSlots = computed(() =>
    this.store.availabilities().filter((slot) => slot.status === 'AVAILABLE'),
  );
  readonly auctions = computed(() =>
    this.session.mode() === 'demo' ? this.store.auctions() : this.apiAuctions(),
  );
  readonly serviceRequests = computed(() =>
    this.session.mode() === 'demo' ? this.visibleDemoServiceRequests() : this.apiServiceRequests(),
  );
  readonly bids = computed(() =>
    this.session.mode() === 'demo' ? this.store.bids() : this.apiBids(),
  );
  readonly openServiceRequests = computed(() =>
    this.serviceRequests().filter(
      (request) => request.status === 'OPEN' && request.buyerId === this.session.user().id,
    ),
  );
  readonly reverseAuctions = computed(() =>
    this.auctions().filter((auction) => auction.auctionType === 'REVERSE'),
  );
  readonly forwardAuctions = computed(() =>
    this.auctions().filter((auction) => auction.auctionType === 'FORWARD'),
  );
  readonly openBidAuctions = computed(() =>
    this.auctions().filter(
      (auction) =>
        auction.status === 'OPEN' &&
        auction.creatorId !== this.session.user().id &&
        this.canBidOnAuction(auction),
    ),
  );

  readonly forwardForm = this.fb.nonNullable.group({
    availabilityId: ['av-003', [Validators.required]],
    title: ['Lelang Kurir Dokumen Prioritas', [Validators.required, Validators.minLength(3)]],
    description: ['Auction untuk layanan kurir dokumen prioritas'],
    auctionType: ['FORWARD' as AuctionType, [Validators.required]],
    startAt: ['2026-07-05T09:00', [Validators.required]],
    endAt: ['2026-07-05T14:00', [Validators.required]],
    startingPrice: [450000, [Validators.required, Validators.min(1)]],
    bidStepAmount: [25000, [Validators.required, Validators.min(1)]],
    currency: ['IDR', [Validators.required]],
  });

  readonly serviceRequestForm = this.fb.nonNullable.group({
    requestType: ['COURIER_SERVICE' as AssetType, [Validators.required]],
    title: ['Pickup Dokumen Harian', [Validators.required, Validators.minLength(3)]],
    description: ['Pickup dokumen harian dari Jakarta Selatan ke Jakarta Pusat.'],
    originLocation: ['Jakarta Selatan'],
    destinationLocation: ['Jakarta Pusat'],
    startAt: ['2026-07-08T09:00', [Validators.required]],
    endAt: ['2026-07-09T17:00', [Validators.required]],
    maxBudget: [500000, [Validators.required, Validators.min(1)]],
    currency: ['IDR', [Validators.required]],
  });

  readonly reverseAuctionForm = this.fb.nonNullable.group({
    serviceRequestId: ['sr-001', [Validators.required]],
    title: ['Reverse Auction Pickup Dokumen', [Validators.required, Validators.minLength(3)]],
    description: ['Vendor menawarkan harga terbaik untuk request buyer.'],
    startAt: ['2026-07-08T10:00', [Validators.required]],
    endAt: ['2026-07-09T15:00', [Validators.required]],
    startingPrice: [500000, [Validators.required, Validators.min(1)]],
    bidStepAmount: [10000, [Validators.required, Validators.min(1)]],
    currency: ['IDR', [Validators.required]],
  });

  readonly bidForm = this.fb.nonNullable.group({
    auctionId: ['auc-002', [Validators.required]],
    amount: [420000, [Validators.required, Validators.min(1)]],
    currency: ['IDR', [Validators.required]],
    notes: ['Vendor bid for reverse auction'],
  });

  ngOnInit(): void {
    this.load();
    this.syncDemoSelections();
  }

  load(): void {
    this.notice.set(null);
    this.error.set(null);

    if (this.session.mode() === 'demo') {
      this.syncDemoSelections();
      return;
    }

    this.loading.set(true);
    forkJoin({
      auctions: this.marketApi.listAuctions(),
      serviceRequests: this.session.hasRole('BUYER')
        ? this.marketApi.listMyServiceRequests()
        : this.marketApi.listServiceRequests(),
      bids: this.marketApi.listMyBids(),
    }).subscribe({
      next: ({ auctions, serviceRequests, bids }) => {
        this.apiAuctions.set(auctions.items);
        this.apiServiceRequests.set(serviceRequests.items);
        this.apiBids.set(bids.items);
        this.syncApiSelections(auctions.items, serviceRequests.items);
        this.loading.set(false);
      },
      error: () => {
        this.error.set('Market data could not be loaded from API.');
        this.loading.set(false);
      },
    });
  }

  createForwardAuction(): void {
    if (!this.canCreateForwardAuction() || this.forwardForm.invalid) {
      this.error.set('Forward auction hanya bisa dibuat oleh Vendor.');
      return;
    }

    const value = this.forwardForm.getRawValue();
    this.notice.set(null);
    this.error.set(null);

    if (this.session.mode() === 'demo') {
      this.store.createAuction(this.session.user(), {
        ...value,
        startAt: new Date(value.startAt).toISOString(),
        endAt: new Date(value.endAt).toISOString(),
      });
      this.notice.set('Demo forward auction created.');
      return;
    }

    this.actionBusy.set(true);
    this.marketApi
      .createAuction({
        ...value,
        startAt: new Date(value.startAt).toISOString(),
        endAt: new Date(value.endAt).toISOString(),
      })
      .subscribe({
        next: (auction) => {
          this.apiAuctions.update((items) => [
            auction,
            ...items.filter((item) => item.id !== auction.id),
          ]);
          this.notice.set('Forward auction created.');
          this.actionBusy.set(false);
        },
        error: () => {
          this.error.set(
            'Forward auction creation failed. Check vendor role, availability ID, and schedule.',
          );
          this.actionBusy.set(false);
        },
      });
  }

  createServiceRequest(): void {
    if (!this.canCreateBuyerDemand() || this.serviceRequestForm.invalid) {
      this.error.set('Service request hanya bisa dibuat oleh Buyer.');
      return;
    }

    const value = this.serviceRequestForm.getRawValue();
    const payload = {
      ...value,
      startAt: new Date(value.startAt).toISOString(),
      endAt: new Date(value.endAt).toISOString(),
      status: 'OPEN' as const,
    };
    this.notice.set(null);
    this.error.set(null);

    if (this.session.mode() === 'demo') {
      const request = this.store.createServiceRequest(this.session.user(), payload);
      if (!request) {
        this.error.set('Demo service request creation failed. Use buyer role.');
        return;
      }

      this.reverseAuctionForm.controls.serviceRequestId.setValue(request.id);
      this.reverseAuctionForm.patchValue({
        title: `Reverse Auction ${request.title}`,
        startingPrice: request.maxBudget || 1,
        currency: request.currency,
      });
      this.notice.set('Demo service request opened.');
      return;
    }

    this.actionBusy.set(true);
    this.marketApi.createServiceRequest(payload).subscribe({
      next: (request) => {
        this.apiServiceRequests.update((items) => [
          request,
          ...items.filter((item) => item.id !== request.id),
        ]);
        this.reverseAuctionForm.controls.serviceRequestId.setValue(request.id);
        this.reverseAuctionForm.patchValue({
          title: `Reverse Auction ${request.title}`,
          startingPrice: request.maxBudget || 1,
          currency: request.currency,
        });
        this.notice.set('Service request opened.');
        this.actionBusy.set(false);
      },
      error: () => {
        this.error.set('Service request creation failed. Check buyer role and request dates.');
        this.actionBusy.set(false);
      },
    });
  }

  createReverseAuction(): void {
    if (!this.canCreateBuyerDemand() || this.reverseAuctionForm.invalid) {
      this.error.set('Reverse auction hanya bisa dibuat oleh Buyer dari service request miliknya.');
      return;
    }

    const value = this.reverseAuctionForm.getRawValue();
    const payload = {
      ...value,
      auctionType: 'REVERSE' as const,
      startAt: new Date(value.startAt).toISOString(),
      endAt: new Date(value.endAt).toISOString(),
    };
    this.notice.set(null);
    this.error.set(null);

    if (this.session.mode() === 'demo') {
      const auction = this.store.createReverseAuction(this.session.user(), payload);
      if (!auction) {
        this.error.set(
          'Demo reverse auction creation failed. Use an open service request owned by buyer.',
        );
        return;
      }

      this.bidForm.controls.auctionId.setValue(auction.id);
      this.notice.set('Demo reverse auction drafted.');
      return;
    }

    this.actionBusy.set(true);
    this.marketApi.createAuction(payload).subscribe({
      next: (auction) => {
        this.apiAuctions.update((items) => [
          auction,
          ...items.filter((item) => item.id !== auction.id),
        ]);
        this.bidForm.controls.auctionId.setValue(auction.id);
        this.notice.set('Reverse auction drafted.');
        this.actionBusy.set(false);
      },
      error: () => {
        this.error.set(
          'Reverse auction creation failed. Check service request status and schedule.',
        );
        this.actionBusy.set(false);
      },
    });
  }

  createBid(): void {
    const selectedAuction = this.auctions().find(
      (auction) => auction.id === this.bidForm.controls.auctionId.value,
    );

    if (
      !this.canSubmitMarketBid() ||
      this.bidForm.invalid ||
      !selectedAuction ||
      !this.canBidOnAuction(selectedAuction)
    ) {
      this.error.set(
        'Bid tidak sesuai role. Buyer bid di forward auction, Vendor bid di reverse auction.',
      );
      return;
    }

    const value = this.bidForm.getRawValue();
    this.notice.set(null);
    this.error.set(null);

    if (this.session.mode() === 'demo') {
      const bid = this.store.createBid(this.session.user(), value);
      if (!bid) {
        this.error.set('Demo bid failed. Check role, auction status, currency, and bid amount.');
        return;
      }

      this.notice.set('Demo bid submitted.');
      return;
    }

    this.actionBusy.set(true);
    this.marketApi.createBid(value).subscribe({
      next: (bid) => {
        this.apiBids.update((items) => [bid, ...items.filter((item) => item.id !== bid.id)]);
        this.notice.set('Bid submitted.');
        this.actionBusy.set(false);
        this.load();
      },
      error: () => {
        this.error.set('Bid submission failed. Check role, auction window, and bid amount.');
        this.actionBusy.set(false);
      },
    });
  }

  publishAuction(auction: Auction): void {
    this.runAuctionAction(auction.id, 'publish');
  }

  closeAuction(auction: Auction): void {
    this.runAuctionAction(auction.id, 'close');
  }

  cancelAuction(auction: Auction): void {
    this.runAuctionAction(auction.id, 'cancel');
  }

  withdrawBid(bid: Bid): void {
    this.notice.set(null);
    this.error.set(null);

    if (this.session.mode() === 'demo') {
      if (!this.store.withdrawBid(bid.id, this.session.user())) {
        this.error.set('Demo bid withdrawal failed.');
        return;
      }

      this.notice.set('Demo bid withdrawn.');
      return;
    }

    this.actionBusy.set(true);
    this.marketApi.withdrawBid(bid.id).subscribe({
      next: (updatedBid) => {
        this.apiBids.update((items) =>
          items.map((item) => (item.id === updatedBid.id ? updatedBid : item)),
        );
        this.notice.set('Bid withdrawn.');
        this.actionBusy.set(false);
      },
      error: () => {
        this.error.set('Bid withdrawal failed.');
        this.actionBusy.set(false);
      },
    });
  }

  assetName(assetId?: string | null): string {
    if (!assetId) {
      return '-';
    }

    return this.store.assets().find((asset) => asset.id === assetId)?.name || assetId;
  }

  sourceLabel(auction: Auction): string {
    if (auction.auctionType === 'REVERSE') {
      return (
        auction.serviceRequest?.title ||
        this.serviceRequests().find((request) => request.id === auction.serviceRequestId)?.title ||
        'Service request'
      );
    }

    if (!auction.availabilityId) {
      return '-';
    }

    const slot = this.store.availabilities().find((item) => item.id === auction.availabilityId);
    if (!slot) {
      return auction.availabilityId;
    }

    return `${this.assetName(slot.assetId)} · ${new Date(slot.startAt).toLocaleDateString('id-ID')}`;
  }

  shortReference(reference: string): string {
    return reference.length > 12 ? reference.slice(-8).toUpperCase() : reference.toUpperCase();
  }

  bestBid(auction: Auction): Bid | null {
    if (this.session.mode() === 'demo') {
      return this.store.bestBid(auction.id);
    }

    return (
      this.bidsForAuction(auction.id).find(
        (bid) => bid.status === 'ACTIVE' || bid.status === 'WINNING',
      ) || null
    );
  }

  bidsForAuction(auctionId: string): Bid[] {
    const auction = this.auctions().find((item) => item.id === auctionId);

    return this.bids()
      .filter((bid) => bid.auctionId === auctionId)
      .sort((left, right) => {
        if (auction?.auctionType === 'REVERSE') {
          return left.amount - right.amount;
        }

        return right.amount - left.amount;
      });
  }

  canManageAuction(auction: Auction): boolean {
    return auction.creatorId === this.session.user().id || this.session.hasRole('ADMIN');
  }

  canBidOnAuction(auction: Auction): boolean {
    if (auction.auctionType === 'FORWARD') {
      return this.session.hasRole('BUYER');
    }

    return this.session.hasRole('VENDOR');
  }

  statusClass(status: string): string {
    if (status === 'OPEN' || status === 'WINNING') {
      return 'ok';
    }

    if (
      status === 'CANCELLED' ||
      status === 'CLOSED' ||
      status === 'REJECTED' ||
      status === 'WITHDRAWN'
    ) {
      return 'stop';
    }

    return 'wait';
  }

  private runAuctionAction(idValue: string, action: 'publish' | 'close' | 'cancel'): void {
    this.notice.set(null);
    this.error.set(null);

    if (this.session.mode() === 'demo') {
      if (action === 'publish') this.store.publishAuction(idValue);
      if (action === 'close') this.store.closeAuction(idValue);
      if (action === 'cancel') this.store.cancelAuction(idValue);
      this.notice.set(`Demo auction ${action} completed.`);
      return;
    }

    this.actionBusy.set(true);
    const request =
      action === 'publish'
        ? this.marketApi.publishAuction(idValue)
        : action === 'close'
          ? this.marketApi.closeAuction(idValue)
          : this.marketApi.cancelAuction(idValue);

    request.subscribe({
      next: (auction) => {
        this.apiAuctions.update((items) =>
          items.map((item) => (item.id === auction.id ? auction : item)),
        );
        this.notice.set(`Auction ${action} completed.`);
        this.actionBusy.set(false);
        this.load();
      },
      error: () => {
        this.error.set(`Auction ${action} failed.`);
        this.actionBusy.set(false);
      },
    });
  }

  private visibleDemoServiceRequests(): ServiceRequest[] {
    const user = this.session.user();

    if (user.roles.includes('BUYER')) {
      return this.store.serviceRequests().filter((request) => request.buyerId === user.id);
    }

    return this.store
      .serviceRequests()
      .filter((request) => request.status === 'OPEN' || request.status === 'ON_AUCTION');
  }

  private syncDemoSelections(): void {
    this.syncApiSelections(this.store.auctions(), this.visibleDemoServiceRequests());
  }

  private syncApiSelections(auctions: Auction[], requests: ServiceRequest[]): void {
    const openRequest = requests.find((request) => request.status === 'OPEN');
    if (openRequest) {
      this.reverseAuctionForm.controls.serviceRequestId.setValue(openRequest.id);
    }

    const bidAuction = auctions.find(
      (auction) => auction.status === 'OPEN' && auction.creatorId !== this.session.user().id,
    );
    if (bidAuction) {
      const bestBid = this.bestBid(bidAuction);
      const nextAmount =
        bidAuction.auctionType === 'REVERSE'
          ? Math.max(
              1,
              (bestBid?.amount || bidAuction.startingPrice) - (bidAuction.bidStepAmount || 1),
            )
          : (bestBid?.amount || bidAuction.startingPrice) + (bidAuction.bidStepAmount || 1);

      this.bidForm.patchValue({
        auctionId: bidAuction.id,
        amount: nextAmount,
        currency: bidAuction.currency,
      });
    }
  }
}
