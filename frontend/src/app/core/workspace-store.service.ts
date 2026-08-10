import { Injectable, computed, signal } from '@angular/core';

import {
  Asset,
  AssetType,
  Auction,
  AuctionType,
  Availability,
  Bid,
  DocumentType,
  Notification,
  NotificationType,
  Order,
  Payment,
  PaymentTargetType,
  RentalOrder,
  ServiceRequest,
  User,
  VerificationRequest,
  Wallet,
  WalletTransaction,
} from './models';

function nowIso(): string {
  return new Date().toISOString();
}

function hoursFromNowIso(hours: number): string {
  return new Date(Date.now() + hours * 60 * 60 * 1000).toISOString();
}

function id(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
}

@Injectable({
  providedIn: 'root',
})
export class WorkspaceStoreService {
  readonly assets = signal<Asset[]>([
    {
      id: 'asset-001',
      ownerId: 'demo-vendor',
      name: 'Secure Document Courier',
      description: 'Layanan kurir dokumen sensitif area Jabodetabek.',
      assetType: 'COURIER_SERVICE',
      status: 'ACTIVE',
      baseLocation: 'Jakarta Selatan',
      serviceArea: 'Jabodetabek',
      capacityValue: 40,
      capacityUnit: 'dokumen/hari',
      metadata: {
        imageUrl: '/images/marketplace/secure-document-courier.jpg',
      },
      createdAt: nowIso(),
    },
    {
      id: 'asset-002',
      ownerId: 'demo-vendor',
      name: 'Warehouse Transit Slot',
      description: 'Ruang transit dokumen dan paket kecil sebelum distribusi.',
      assetType: 'WAREHOUSE',
      status: 'ACTIVE',
      baseLocation: 'Tangerang',
      serviceArea: 'Banten dan Jakarta Barat',
      capacityValue: 120,
      capacityUnit: 'box',
      metadata: {
        imageUrl: '/images/marketplace/warehouse-transit.jpg',
      },
      createdAt: nowIso(),
    },
  ]);

  readonly availabilities = signal<Availability[]>([
    {
      id: 'av-001',
      assetId: 'asset-001',
      status: 'RESERVED',
      startAt: hoursFromNowIso(24),
      endAt: hoursFromNowIso(30),
      priceAmount: 450000,
      currency: 'IDR',
      notes: 'Slot kurir reguler',
    },
    {
      id: 'av-002',
      assetId: 'asset-002',
      status: 'RESERVED',
      startAt: hoursFromNowIso(36),
      endAt: hoursFromNowIso(44),
      priceAmount: 950000,
      currency: 'IDR',
      notes: 'Dipakai auction aktif',
    },
    {
      id: 'av-003',
      assetId: 'asset-001',
      status: 'AVAILABLE',
      startAt: hoursFromNowIso(72),
      endAt: hoursFromNowIso(80),
      priceAmount: 480000,
      currency: 'IDR',
      notes: 'Slot kurir siap disewa langsung',
    },
    {
      id: 'av-004',
      assetId: 'asset-002',
      status: 'AVAILABLE',
      startAt: hoursFromNowIso(96),
      endAt: hoursFromNowIso(104),
      priceAmount: 950000,
      currency: 'IDR',
      notes: 'Slot gudang transit siap disewa langsung',
    },
  ]);

  readonly auctions = signal<Auction[]>([
    {
      id: 'auc-001',
      creatorId: 'demo-vendor',
      assetId: 'asset-002',
      availabilityId: 'av-002',
      title: 'Transit Dokumen Legal Korporat',
      description: 'Lelang slot transit dan handling dokumen legal.',
      auctionType: 'FORWARD',
      status: 'SCHEDULED',
      startAt: '2026-07-04T02:00:00.000Z',
      endAt: '2026-07-04T07:00:00.000Z',
      startingPrice: 950000,
      bidStepAmount: 50000,
      currency: 'IDR',
      publishedAt: nowIso(),
    },
    {
      id: 'auc-002',
      creatorId: 'demo-buyer',
      assetId: null,
      availabilityId: null,
      serviceRequestId: 'sr-001',
      title: 'Reverse Auction Pickup Dokumen Harian',
      description: 'Buyer mencari vendor untuk pickup dokumen harian area Jakarta.',
      auctionType: 'REVERSE',
      status: 'OPEN',
      startAt: nowIso(),
      endAt: new Date(Date.now() + 36 * 60 * 60 * 1000).toISOString(),
      startingPrice: 500000,
      bidStepAmount: 10000,
      currency: 'IDR',
      publishedAt: nowIso(),
    },
  ]);

  readonly serviceRequests = signal<ServiceRequest[]>([
    {
      id: 'sr-001',
      buyerId: 'demo-buyer',
      requestType: 'COURIER_SERVICE',
      title: 'Pickup Dokumen Harian',
      description: 'Pickup dokumen harian dari Jakarta Selatan ke Jakarta Pusat.',
      originLocation: 'Jakarta Selatan',
      destinationLocation: 'Jakarta Pusat',
      startAt: nowIso(),
      endAt: new Date(Date.now() + 48 * 60 * 60 * 1000).toISOString(),
      maxBudget: 500000,
      currency: 'IDR',
      status: 'ON_AUCTION',
      openedAt: nowIso(),
      createdAt: nowIso(),
    },
  ]);

  readonly bids = signal<Bid[]>([
    {
      id: 'bid-demo-002',
      auctionId: 'auc-002',
      bidderId: 'demo-vendor',
      amount: 430000,
      currency: 'IDR',
      status: 'ACTIVE',
      notes: 'Demo reverse auction bid',
      submittedAt: nowIso(),
      createdAt: nowIso(),
    },
  ]);

  readonly rentals = signal<RentalOrder[]>([
    {
      id: 'rental-001',
      buyerId: 'demo-buyer',
      vendorId: 'demo-vendor',
      assetId: 'asset-001',
      availabilityId: 'av-001',
      priceAmount: 450000,
      currency: 'IDR',
      status: 'PENDING_PAYMENT',
      notes: 'Direct rental order sample',
      createdAt: nowIso(),
    },
  ]);

  readonly orders = signal<Order[]>([
    {
      id: 'order-demo-001',
      orderType: 'FORWARD_AUCTION',
      auctionId: 'auc-001',
      winningBidId: 'bid-demo-001',
      buyerId: 'demo-buyer',
      vendorId: 'demo-vendor',
      assetId: 'asset-002',
      availabilityId: 'av-002',
      serviceRequestId: null,
      amount: 950000,
      currency: 'IDR',
      status: 'PENDING_PAYMENT',
      createdAt: nowIso(),
    },
  ]);

  readonly wallets = signal<Wallet[]>([
    {
      id: 'wallet-demo-buyer',
      userId: 'demo-buyer',
      balance: 1750000,
      currency: 'IDR',
      createdAt: nowIso(),
      updatedAt: nowIso(),
    },
  ]);

  readonly payments = signal<Payment[]>([]);

  readonly walletTransactions = signal<WalletTransaction[]>([
    {
      id: 'wtx-demo-opening',
      walletId: 'wallet-demo-buyer',
      userId: 'demo-buyer',
      paymentId: null,
      type: 'TOP_UP',
      status: 'SUCCEEDED',
      amount: 1750000,
      currency: 'IDR',
      balanceBefore: 0,
      balanceAfter: 1750000,
      description: 'Demo opening balance',
      referenceType: 'TOP_UP',
      referenceId: null,
      createdAt: nowIso(),
    },
  ]);

  readonly notifications = signal<Notification[]>([
    {
      id: 'notif-demo-opening',
      userId: 'demo-buyer',
      type: 'WALLET_TOP_UP',
      title: 'Wallet top up berhasil',
      message: 'Saldo awal demo sudah tersedia untuk mencoba payment simulasi.',
      referenceType: 'TOP_UP',
      referenceId: null,
      readAt: null,
      createdAt: nowIso(),
    },
  ]);

  readonly verifications = signal<VerificationRequest[]>([
    {
      id: 'vr-002',
      userId: 'demo-buyer',
      status: 'PENDING',
      documentType: 'COMPANY_LEGAL_DOCUMENT',
      documentNumber: 'NIB-0002',
      documentUrl: 'https://example.com/buyer-company.pdf',
      companyName: 'PT Buyer Demo',
      submittedNote: 'Buyer membutuhkan akses reverse auction.',
      reviewNote: null,
      reviewedAt: null,
      createdAt: nowIso(),
    },
    {
      id: 'vr-001',
      userId: 'demo-vendor',
      status: 'APPROVED',
      documentType: 'COMPANY_LEGAL_DOCUMENT',
      documentNumber: 'NIB-0001',
      documentUrl: 'https://example.com/nib.pdf',
      companyName: 'PT Vendor Demo',
      submittedNote: 'Vendor logistics partner',
      reviewNote: 'Dokumen valid',
      reviewedAt: nowIso(),
      createdAt: nowIso(),
    },
  ]);

  readonly metrics = computed(() => {
    const assets = this.assets();
    const availabilities = this.availabilities();
    const auctions = this.auctions();

    return {
      activeAssets: assets.filter((asset) => asset.status === 'ACTIVE').length,
      availableSlots: availabilities.filter((availability) => availability.status === 'AVAILABLE')
        .length,
      runningAuctions: auctions.filter(
        (auction) => auction.status === 'SCHEDULED' || auction.status === 'OPEN',
      ).length,
      openServiceRequests: this.serviceRequests().filter(
        (request) => request.status === 'OPEN' || request.status === 'ON_AUCTION',
      ).length,
      pendingRentals: this.rentals().filter((rental) => rental.status === 'PENDING_PAYMENT').length,
      unreadNotifications: this.notifications().filter((notification) => !notification.readAt)
        .length,
      pendingVerifications: this.verifications().filter((request) => request.status === 'PENDING')
        .length,
    };
  });

  createAsset(
    owner: User,
    payload: {
      name: string;
      description?: string | null;
      assetType: AssetType;
      baseLocation: string;
      serviceArea?: string | null;
      capacityValue?: number | null;
      capacityUnit?: string | null;
    },
  ): void {
    this.assets.update((assets) => [
      {
        id: id('asset'),
        ownerId: owner.id,
        status: 'ACTIVE',
        createdAt: nowIso(),
        ...payload,
      },
      ...assets,
    ]);
  }

  createAvailability(payload: {
    assetId: string;
    startAt: string;
    endAt: string;
    priceAmount?: number | null;
    currency: string;
    notes?: string | null;
  }): void {
    this.availabilities.update((items) => [
      {
        id: id('av'),
        status: 'AVAILABLE',
        ...payload,
      },
      ...items,
    ]);
  }

  createAuction(
    creator: User,
    payload: {
      availabilityId: string;
      title: string;
      description?: string | null;
      auctionType: AuctionType;
      startAt: string;
      endAt: string;
      startingPrice: number;
      bidStepAmount?: number | null;
      currency: string;
    },
  ): void {
    const availability = this.availabilities().find((item) => item.id === payload.availabilityId);
    if (!availability) {
      return;
    }

    this.auctions.update((items) => [
      {
        id: id('auc'),
        creatorId: creator.id,
        assetId: availability.assetId,
        status: 'DRAFT',
        reservePrice: null,
        publishedAt: null,
        cancelledAt: null,
        closedAt: null,
        ...payload,
      },
      ...items,
    ]);
  }

  createServiceRequest(
    buyer: User,
    payload: {
      requestType: AssetType;
      title: string;
      description?: string | null;
      originLocation?: string | null;
      destinationLocation?: string | null;
      startAt: string;
      endAt: string;
      maxBudget?: number | null;
      currency: string;
    },
  ): ServiceRequest | null {
    if (!buyer.roles.includes('BUYER')) {
      return null;
    }

    const request: ServiceRequest = {
      id: id('sr'),
      buyerId: buyer.id,
      status: 'OPEN',
      openedAt: nowIso(),
      createdAt: nowIso(),
      ...payload,
    };

    this.serviceRequests.update((items) => [request, ...items]);

    return request;
  }

  createReverseAuction(
    creator: User,
    payload: {
      serviceRequestId: string;
      title: string;
      description?: string | null;
      startAt: string;
      endAt: string;
      startingPrice: number;
      bidStepAmount?: number | null;
      currency: string;
    },
  ): Auction | null {
    const serviceRequest = this.serviceRequests().find(
      (item) => item.id === payload.serviceRequestId,
    );
    if (
      !serviceRequest ||
      serviceRequest.buyerId !== creator.id ||
      serviceRequest.status !== 'OPEN'
    ) {
      return null;
    }

    const auction: Auction = {
      id: id('auc'),
      creatorId: creator.id,
      assetId: null,
      availabilityId: null,
      auctionType: 'REVERSE',
      status: 'DRAFT',
      reservePrice: null,
      publishedAt: null,
      cancelledAt: null,
      closedAt: null,
      ...payload,
    };

    this.auctions.update((items) => [auction, ...items]);

    return auction;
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

  bestBid(auctionId: string): Bid | null {
    return (
      this.bidsForAuction(auctionId).find(
        (bid) => bid.status === 'ACTIVE' || bid.status === 'WINNING',
      ) || null
    );
  }

  createBid(
    bidder: User,
    payload: { auctionId: string; amount: number; currency: string; notes?: string | null },
  ): Bid | null {
    const auction = this.auctions().find((item) => item.id === payload.auctionId);
    if (
      !auction ||
      auction.creatorId === bidder.id ||
      auction.status !== 'OPEN' ||
      auction.currency !== payload.currency
    ) {
      return null;
    }

    if (auction.auctionType === 'REVERSE' && !bidder.roles.includes('VENDOR')) {
      return null;
    }

    if (auction.auctionType === 'FORWARD' && !bidder.roles.includes('BUYER')) {
      return null;
    }

    const bestBid = this.bestBid(auction.id);
    const step = auction.bidStepAmount || 1;

    if (auction.auctionType === 'REVERSE') {
      const maxAmount = bestBid ? bestBid.amount - step : auction.startingPrice;
      if (payload.amount > maxAmount) {
        return null;
      }
    } else {
      const minAmount = bestBid ? bestBid.amount + step : auction.startingPrice;
      if (payload.amount < minAmount) {
        return null;
      }
    }

    const bid: Bid = {
      id: id('bid'),
      auctionId: auction.id,
      bidderId: bidder.id,
      amount: payload.amount,
      currency: payload.currency,
      status: 'ACTIVE',
      notes: payload.notes || null,
      submittedAt: nowIso(),
      createdAt: nowIso(),
    };

    this.bids.update((items) => [bid, ...items]);
    this.pushNotification(auction.creatorId, {
      type: 'BID_SUBMITTED',
      title: 'Bid baru masuk',
      message: `Bid ${bid.currency} ${bid.amount} masuk untuk auction ${auction.title}.`,
      referenceType: 'AUCTION',
      referenceId: auction.id,
    });
    this.pushNotification(bid.bidderId, {
      type: 'BID_SUBMITTED',
      title: 'Bid berhasil dikirim',
      message: `Bid ${bid.currency} ${bid.amount} berhasil dikirim untuk auction ${auction.title}.`,
      referenceType: 'BID',
      referenceId: bid.id,
    });

    return bid;
  }

  withdrawBid(idValue: string, bidder: User): boolean {
    const bid = this.bids().find((item) => item.id === idValue);
    if (!bid || bid.bidderId !== bidder.id || bid.status !== 'ACTIVE') {
      return false;
    }

    this.bids.update((items) =>
      items.map((item) =>
        item.id === idValue ? { ...item, status: 'WITHDRAWN', withdrawnAt: nowIso() } : item,
      ),
    );
    const auction = this.auctions().find((item) => item.id === bid.auctionId);

    if (auction) {
      this.pushNotification(auction.creatorId, {
        type: 'BID_WITHDRAWN',
        title: 'Bid ditarik',
        message: `Bid ${bid.currency} ${bid.amount} ditarik dari auction ${auction.title}.`,
        referenceType: 'AUCTION',
        referenceId: auction.id,
      });
    }

    this.pushNotification(bid.bidderId, {
      type: 'BID_WITHDRAWN',
      title: 'Bid ditarik',
      message: `Bid ${bid.currency} ${bid.amount} berhasil ditarik.`,
      referenceType: 'BID',
      referenceId: bid.id,
    });

    return true;
  }

  createRental(
    buyer: User,
    payload: { availabilityId: string; notes?: string | null },
  ): RentalOrder | null {
    const availability = this.availabilities().find((item) => item.id === payload.availabilityId);
    if (!availability || availability.status !== 'AVAILABLE') {
      return null;
    }

    const asset = this.assets().find((item) => item.id === availability.assetId);
    if (!asset || asset.ownerId === buyer.id) {
      return null;
    }

    const rental: RentalOrder = {
      id: id('rental'),
      buyerId: buyer.id,
      vendorId: asset.ownerId,
      assetId: asset.id,
      availabilityId: availability.id,
      priceAmount: availability.priceAmount || 0,
      currency: availability.currency,
      status: 'PENDING_PAYMENT',
      notes: payload.notes || null,
      createdAt: nowIso(),
    };

    this.availabilities.update((items) =>
      items.map((item) => (item.id === availability.id ? { ...item, status: 'RESERVED' } : item)),
    );

    this.rentals.update((items) => [rental, ...items]);

    return rental;
  }

  cancelRental(idValue: string, reason?: string): boolean {
    const rental = this.rentals().find((item) => item.id === idValue);
    if (!rental || rental.status !== 'PENDING_PAYMENT') {
      return false;
    }

    this.availabilities.update((items) =>
      items.map((item) =>
        item.id === rental.availabilityId ? { ...item, status: 'AVAILABLE' } : item,
      ),
    );
    this.rentals.update((items) =>
      items.map((item) =>
        item.id === idValue ? { ...item, status: 'CANCELLED', cancelledAt: nowIso() } : item,
      ),
    );
    this.notifyOrderParties(rental.buyerId, rental.vendorId, {
      type: 'RENTAL_CANCELLED',
      title: 'Direct rental dibatalkan',
      message: `Direct rental ${rental.id} dibatalkan sebelum pembayaran.${
        reason?.trim() ? ` Alasan pembatalan: ${reason.trim()}` : ''
      }`,
      referenceType: 'RENTAL_ORDER',
      referenceId: rental.id,
    });

    return true;
  }

  ensureWallet(user: User): Wallet {
    const existingWallet = this.wallets().find((wallet) => wallet.userId === user.id);
    if (existingWallet) {
      return existingWallet;
    }

    const wallet: Wallet = {
      id: id('wallet'),
      userId: user.id,
      balance: 0,
      currency: 'IDR',
      createdAt: nowIso(),
      updatedAt: nowIso(),
    };

    this.wallets.update((items) => [wallet, ...items]);

    return wallet;
  }

  ordersForUser(user: User): Order[] {
    return this.orders().filter((order) => order.buyerId === user.id || order.vendorId === user.id);
  }

  rentalsForUser(user: User): RentalOrder[] {
    return this.rentals().filter(
      (rental) => rental.buyerId === user.id || rental.vendorId === user.id,
    );
  }

  paymentsForUser(user: User): Payment[] {
    return this.payments().filter((payment) => payment.payerId === user.id);
  }

  walletTransactionsForUser(user: User): WalletTransaction[] {
    return this.walletTransactions().filter((transaction) => transaction.userId === user.id);
  }

  notificationsForUser(user: User): Notification[] {
    return this.notifications()
      .filter((notification) => notification.userId === user.id)
      .sort(
        (left, right) => new Date(right.createdAt).getTime() - new Date(left.createdAt).getTime(),
      );
  }

  unreadNotificationsForUser(user: User): Notification[] {
    return this.notificationsForUser(user).filter((notification) => !notification.readAt);
  }

  markNotificationRead(user: User, notificationId: string): boolean {
    const notification = this.notifications().find((item) => item.id === notificationId);
    if (!notification || notification.userId !== user.id) {
      return false;
    }

    this.notifications.update((items) =>
      items.map((item) =>
        item.id === notificationId ? { ...item, readAt: item.readAt || nowIso() } : item,
      ),
    );

    return true;
  }

  markAllNotificationsRead(user: User): number {
    let updatedCount = 0;

    this.notifications.update((items) =>
      items.map((item) => {
        if (item.userId !== user.id || item.readAt) {
          return item;
        }

        updatedCount += 1;
        return { ...item, readAt: nowIso() };
      }),
    );

    return updatedCount;
  }

  topUpWallet(
    user: User,
    payload: { amount: number; currency: string; description?: string | null },
  ): Wallet {
    const currency = payload.currency.toUpperCase();
    const wallet = this.ensureWallet(user);

    if (wallet.currency !== currency) {
      throw new Error('Wallet currency must match top up currency.');
    }

    const balanceBefore = wallet.balance;
    const balanceAfter = balanceBefore + payload.amount;
    const updatedWallet: Wallet = {
      ...wallet,
      balance: balanceAfter,
      updatedAt: nowIso(),
    };

    this.wallets.update((items) =>
      items.map((item) => (item.id === wallet.id ? updatedWallet : item)),
    );
    this.walletTransactions.update((items) => [
      {
        id: id('wtx'),
        walletId: wallet.id,
        userId: user.id,
        paymentId: null,
        type: 'TOP_UP',
        status: 'SUCCEEDED',
        amount: payload.amount,
        currency,
        balanceBefore,
        balanceAfter,
        description: payload.description || 'Simulated wallet top up',
        referenceType: 'TOP_UP',
        referenceId: null,
        createdAt: nowIso(),
      },
      ...items,
    ]);
    this.pushNotification(user.id, {
      type: 'WALLET_TOP_UP',
      title: 'Wallet top up berhasil',
      message: `Saldo wallet bertambah ${currency} ${payload.amount}.`,
      referenceType: 'TOP_UP',
      referenceId: null,
    });

    return updatedWallet;
  }

  payAuctionOrder(user: User, orderId: string): Payment {
    const order = this.orders().find((item) => item.id === orderId);
    if (!order || order.buyerId !== user.id) {
      throw new Error('Only the buyer can pay this auction order.');
    }

    if (order.status !== 'PENDING_PAYMENT') {
      throw new Error('Only pending auction orders can be paid.');
    }

    const payment = this.payFromWallet(
      user,
      'AUCTION_ORDER',
      order.id,
      order.amount,
      order.currency,
      () => {
        this.orders.update((items) =>
          items.map((item) =>
            item.id === order.id ? { ...item, status: 'CONFIRMED', confirmedAt: nowIso() } : item,
          ),
        );
      },
    );

    this.pushNotification(order.vendorId, {
      type: 'PAYMENT_SUCCEEDED',
      title: 'Order sudah dibayar',
      message: `Buyer menyelesaikan pembayaran simulasi ${order.currency} ${order.amount}.`,
      referenceType: 'AUCTION_ORDER',
      referenceId: order.id,
    });

    return payment;
  }

  payRentalOrder(user: User, rentalId: string): Payment {
    const rental = this.rentals().find((item) => item.id === rentalId);
    if (!rental || rental.buyerId !== user.id) {
      throw new Error('Only the buyer can pay this rental order.');
    }

    if (rental.status !== 'PENDING_PAYMENT') {
      throw new Error('Only pending rental orders can be paid.');
    }

    const payment = this.payFromWallet(
      user,
      'RENTAL_ORDER',
      rental.id,
      rental.priceAmount,
      rental.currency,
      () => {
        this.rentals.update((items) =>
          items.map((item) =>
            item.id === rental.id ? { ...item, status: 'CONFIRMED', confirmedAt: nowIso() } : item,
          ),
        );
      },
    );

    this.pushNotification(rental.vendorId, {
      type: 'PAYMENT_SUCCEEDED',
      title: 'Direct rental sudah dibayar',
      message: `Buyer menyelesaikan pembayaran simulasi ${rental.currency} ${rental.priceAmount}.`,
      referenceType: 'RENTAL_ORDER',
      referenceId: rental.id,
    });

    return payment;
  }

  cancelAuctionOrder(user: User, orderId: string, reason?: string): boolean {
    const order = this.orders().find((item) => item.id === orderId);
    const canManage =
      user.roles.includes('ADMIN') || order?.buyerId === user.id || order?.vendorId === user.id;

    if (!order || order.status !== 'PENDING_PAYMENT' || !canManage) {
      return false;
    }

    this.orders.update((items) =>
      items.map((item) =>
        item.id === orderId ? { ...item, status: 'CANCELLED', cancelledAt: nowIso() } : item,
      ),
    );
    this.notifyOrderParties(order.buyerId, order.vendorId, {
      type: 'ORDER_CANCELLED',
      title: 'Auction order dibatalkan',
      message: `Auction order ${order.id} dibatalkan sebelum pembayaran.${
        reason?.trim() ? ` Alasan pembatalan: ${reason.trim()}` : ''
      }`,
      referenceType: order.orderType,
      referenceId: order.id,
    });

    return true;
  }

  completeAuctionOrder(user: User, orderId: string, completionNote: string): boolean {
    const order = this.orders().find((item) => item.id === orderId);
    const canManage = user.roles.includes('ADMIN') || order?.vendorId === user.id;
    const normalizedNote = completionNote.trim();

    if (
      !order ||
      order.status !== 'CONFIRMED' ||
      !canManage ||
      normalizedNote.length < 10 ||
      normalizedNote.length > 1000
    ) {
      return false;
    }

    this.orders.update((items) =>
      items.map((item) =>
        item.id === orderId ? { ...item, status: 'COMPLETED', completedAt: nowIso() } : item,
      ),
    );
    this.notifyOrderParties(order.buyerId, order.vendorId, {
      type: 'ORDER_COMPLETED',
      title: 'Auction order selesai',
      message: `Auction order ${order.id} sudah ditandai selesai. Catatan pemenuhan: ${normalizedNote}`,
      referenceType: order.orderType,
      referenceId: order.id,
    });

    return true;
  }

  completeRentalOrder(user: User, rentalId: string, completionNote: string): boolean {
    const rental = this.rentals().find((item) => item.id === rentalId);
    const normalizedNote = completionNote.trim();
    if (
      !rental ||
      rental.status !== 'CONFIRMED' ||
      (rental.vendorId !== user.id && !user.roles.includes('ADMIN')) ||
      normalizedNote.length < 10 ||
      normalizedNote.length > 1000
    ) {
      return false;
    }

    this.rentals.update((items) =>
      items.map((item) =>
        item.id === rentalId ? { ...item, status: 'COMPLETED', completedAt: nowIso() } : item,
      ),
    );
    this.notifyOrderParties(rental.buyerId, rental.vendorId, {
      type: 'RENTAL_COMPLETED',
      title: 'Direct rental selesai',
      message: `Direct rental ${rental.id} sudah ditandai selesai. Catatan pemenuhan: ${normalizedNote}`,
      referenceType: 'RENTAL_ORDER',
      referenceId: rental.id,
    });

    return true;
  }

  submitVerification(
    user: User,
    payload: {
      documentType: DocumentType;
      documentNumber?: string | null;
      documentUrl: string;
      companyName?: string | null;
      submittedNote?: string | null;
    },
  ): void {
    this.verifications.update((items) => [
      {
        id: id('vr'),
        userId: user.id,
        status: 'PENDING',
        createdAt: nowIso(),
        ...payload,
      },
      ...items,
    ]);
  }

  approveVerification(idValue: string): void {
    const verification = this.verifications().find((item) => item.id === idValue);

    this.verifications.update((items) =>
      items.map((item) =>
        item.id === idValue
          ? {
              ...item,
              status: 'APPROVED',
              reviewNote: 'Approved from frontend console',
              reviewedAt: nowIso(),
            }
          : item,
      ),
    );

    if (verification) {
      this.pushNotification(verification.userId, {
        type: 'VERIFICATION_APPROVED',
        title: 'Verification approved',
        message: 'Dokumen verifikasi disetujui. Akun sudah berstatus verified.',
        referenceType: 'VERIFICATION_REQUEST',
        referenceId: verification.id,
      });
    }
  }

  rejectVerification(idValue: string): void {
    const verification = this.verifications().find((item) => item.id === idValue);

    this.verifications.update((items) =>
      items.map((item) =>
        item.id === idValue
          ? {
              ...item,
              status: 'REJECTED',
              reviewNote: 'Rejected from frontend console',
              reviewedAt: nowIso(),
            }
          : item,
      ),
    );

    if (verification) {
      this.pushNotification(verification.userId, {
        type: 'VERIFICATION_REJECTED',
        title: 'Verification rejected',
        message:
          'Dokumen verifikasi ditolak. Periksa catatan review dan ajukan ulang bila diperlukan.',
        referenceType: 'VERIFICATION_REQUEST',
        referenceId: verification.id,
      });
    }
  }

  publishAuction(idValue: string): void {
    const auction = this.auctions().find((item) => item.id === idValue);
    if (!auction) {
      return;
    }

    this.availabilities.update((items) =>
      items.map((item) =>
        item.id === auction.availabilityId ? { ...item, status: 'RESERVED' } : item,
      ),
    );
    if (auction.auctionType === 'REVERSE' && auction.serviceRequestId) {
      this.serviceRequests.update((items) =>
        items.map((item) =>
          item.id === auction.serviceRequestId ? { ...item, status: 'ON_AUCTION' } : item,
        ),
      );
    }
    this.auctions.update((items) =>
      items.map((item) =>
        item.id === idValue
          ? { ...item, status: 'OPEN', publishedAt: nowIso(), cancelledAt: null }
          : item,
      ),
    );
  }

  cancelAuction(idValue: string): void {
    const auction = this.auctions().find((item) => item.id === idValue);
    if (!auction) {
      return;
    }

    this.availabilities.update((items) =>
      items.map((item) =>
        item.id === auction.availabilityId ? { ...item, status: 'AVAILABLE' } : item,
      ),
    );
    if (auction.auctionType === 'REVERSE' && auction.serviceRequestId) {
      this.serviceRequests.update((items) =>
        items.map((item) =>
          item.id === auction.serviceRequestId ? { ...item, status: 'OPEN' } : item,
        ),
      );
    }
    this.auctions.update((items) =>
      items.map((item) =>
        item.id === idValue ? { ...item, status: 'CANCELLED', cancelledAt: nowIso() } : item,
      ),
    );
  }

  closeAuction(idValue: string): void {
    const auction = this.auctions().find((item) => item.id === idValue);
    if (!auction) {
      return;
    }

    const winningBid = this.bestBid(idValue);
    if (winningBid?.status === 'ACTIVE') {
      this.bids.update((items) =>
        items.map((item) => {
          if (item.id === winningBid.id) {
            return { ...item, status: 'WINNING' };
          }

          if (item.auctionId === idValue && item.status === 'ACTIVE') {
            return { ...item, status: 'REJECTED' };
          }

          return item;
        }),
      );

      this.orders.update((items) => [
        {
          id: id('order'),
          orderType: auction.auctionType === 'REVERSE' ? 'REVERSE_AUCTION' : 'FORWARD_AUCTION',
          auctionId: auction.id,
          winningBidId: winningBid.id,
          buyerId: auction.auctionType === 'REVERSE' ? auction.creatorId : winningBid.bidderId,
          vendorId: auction.auctionType === 'REVERSE' ? winningBid.bidderId : auction.creatorId,
          assetId: auction.assetId || null,
          availabilityId: auction.availabilityId || null,
          serviceRequestId: auction.serviceRequestId || null,
          amount: winningBid.amount,
          currency: winningBid.currency,
          status: 'PENDING_PAYMENT',
          createdAt: nowIso(),
        },
        ...items,
      ]);

      const orderType = auction.auctionType === 'REVERSE' ? 'REVERSE_AUCTION' : 'FORWARD_AUCTION';
      const buyerId = auction.auctionType === 'REVERSE' ? auction.creatorId : winningBid.bidderId;
      const vendorId = auction.auctionType === 'REVERSE' ? winningBid.bidderId : auction.creatorId;

      this.notifyOrderParties(buyerId, vendorId, {
        type: 'AUCTION_WINNER_SELECTED',
        title: 'Auction winner selected',
        message: `Pemenang auction ${auction.title} sudah dipilih dengan nilai ${winningBid.currency} ${winningBid.amount}.`,
        referenceType: orderType,
        referenceId: auction.id,
      });
    }

    if (auction.auctionType === 'REVERSE' && auction.serviceRequestId) {
      this.serviceRequests.update((items) =>
        items.map((item) =>
          item.id === auction.serviceRequestId
            ? { ...item, status: 'CLOSED', closedAt: nowIso() }
            : item,
        ),
      );
    }

    this.auctions.update((items) =>
      items.map((item) =>
        item.id === idValue ? { ...item, status: 'CLOSED', closedAt: nowIso() } : item,
      ),
    );
    this.pushNotification(auction.creatorId, {
      type: 'AUCTION_CLOSED',
      title: 'Auction ditutup',
      message: `Auction ${auction.title} sudah ditutup.`,
      referenceType: 'AUCTION',
      referenceId: auction.id,
    });
  }

  private notifyOrderParties(
    buyerId: string,
    vendorId: string,
    payload: {
      type: NotificationType;
      title: string;
      message: string;
      referenceType?: string | null;
      referenceId?: string | null;
    },
  ): void {
    this.pushNotification(buyerId, payload);

    if (vendorId !== buyerId) {
      this.pushNotification(vendorId, payload);
    }
  }

  private pushNotification(
    userId: string,
    payload: {
      type: NotificationType;
      title: string;
      message: string;
      referenceType?: string | null;
      referenceId?: string | null;
    },
  ): void {
    this.notifications.update((items) => [
      {
        id: id('notif'),
        userId,
        readAt: null,
        createdAt: nowIso(),
        ...payload,
      },
      ...items,
    ]);
  }

  private payFromWallet(
    user: User,
    targetType: PaymentTargetType,
    targetId: string,
    amount: number,
    currency: string,
    markConfirmed: () => void,
  ): Payment {
    const wallet = this.ensureWallet(user);

    if (wallet.currency !== currency) {
      throw new Error('Wallet currency must match payment currency.');
    }

    if (wallet.balance < amount) {
      throw new Error('Insufficient wallet balance.');
    }

    const paymentId = id('pay');
    const balanceBefore = wallet.balance;
    const balanceAfter = balanceBefore - amount;
    const now = nowIso();
    const updatedWallet: Wallet = {
      ...wallet,
      balance: balanceAfter,
      updatedAt: now,
    };
    const payment: Payment = {
      id: paymentId,
      payerId: user.id,
      walletId: wallet.id,
      targetType,
      orderId: targetType === 'AUCTION_ORDER' ? targetId : null,
      rentalOrderId: targetType === 'RENTAL_ORDER' ? targetId : null,
      amount,
      currency,
      status: 'SUCCEEDED',
      paidAt: now,
      failedReason: null,
      createdAt: now,
      updatedAt: now,
    };

    this.wallets.update((items) =>
      items.map((item) => (item.id === wallet.id ? updatedWallet : item)),
    );
    markConfirmed();
    this.payments.update((items) => [payment, ...items]);
    this.walletTransactions.update((items) => [
      {
        id: id('wtx'),
        walletId: wallet.id,
        userId: user.id,
        paymentId,
        type: 'PAYMENT',
        status: 'SUCCEEDED',
        amount,
        currency,
        balanceBefore,
        balanceAfter,
        description: `Demo payment for ${targetType}`,
        referenceType: targetType,
        referenceId: targetId,
        createdAt: now,
      },
      ...items,
    ]);
    this.pushNotification(user.id, {
      type: 'PAYMENT_SUCCEEDED',
      title: 'Payment berhasil',
      message: `Pembayaran simulasi ${currency} ${amount} berhasil dan order sudah dikonfirmasi.`,
      referenceType: targetType,
      referenceId: targetId,
    });

    return payment;
  }
}
