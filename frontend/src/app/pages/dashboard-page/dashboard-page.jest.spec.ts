import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { of } from 'rxjs';

import { AdminApiService } from '../../core/admin-api.service';
import { FinanceApiService } from '../../core/finance-api.service';
import { MarketApiService } from '../../core/market-api.service';
import {
  AdminDashboardSummary,
  Asset,
  Auction,
  Availability,
  Notification,
  RentalOrder,
  RoleName,
  ServiceRequest,
  User,
  Wallet,
} from '../../core/models';
import { OperationsApiService } from '../../core/operations-api.service';
import { SellerApiService } from '../../core/seller-api.service';
import { SessionService } from '../../core/session.service';
import { DashboardPage } from './dashboard-page';
import { CatalogIndexService } from '../../core/catalog-index.service';

const SELLER: User = {
  id: 'seller-api',
  name: 'Seller API',
  email: 'seller@example.test',
  verificationStatus: 'VERIFIED',
  status: 'ACTIVE',
  roles: ['VENDOR'],
};

const ADMIN: User = {
  id: 'admin-api',
  name: 'Admin API',
  email: 'admin@example.test',
  verificationStatus: 'VERIFIED',
  status: 'ACTIVE',
  roles: ['ADMIN'],
};

const BUYER: User = {
  id: 'buyer-api',
  name: 'Buyer API',
  email: 'buyer@example.test',
  verificationStatus: 'VERIFIED',
  status: 'ACTIVE',
  roles: ['BUYER'],
};

const ASSET: Asset = {
  id: 'asset-api',
  ownerId: SELLER.id,
  name: 'Studio API Seller',
  assetType: 'OTHER',
  status: 'ACTIVE',
  baseLocation: 'Jakarta Selatan',
  createdAt: '2026-09-01T08:00:00.000Z',
};

const AVAILABILITY: Availability = {
  id: 'availability-api',
  assetId: ASSET.id,
  status: 'AVAILABLE',
  startAt: '2099-09-10T01:00:00.000Z',
  endAt: '2099-09-10T09:00:00.000Z',
  currency: 'IDR',
};

const AUCTION: Auction = {
  id: 'auction-api',
  creatorId: 'buyer-api',
  title: 'Kebutuhan Produksi Buyer',
  auctionType: 'REVERSE',
  status: 'OPEN',
  startAt: '2026-09-01T01:00:00.000Z',
  endAt: '2099-09-12T09:00:00.000Z',
  startingPrice: 5000000,
  currency: 'IDR',
};

const RENTAL: RentalOrder = {
  id: 'rental-api',
  buyerId: 'buyer-api',
  vendorId: SELLER.id,
  assetId: ASSET.id,
  availabilityId: AVAILABILITY.id,
  bookingStartAt: '2026-09-01T01:00:00.000Z',
  bookingEndAt: '2026-09-01T09:00:00.000Z',
  priceAmount: 650000,
  currency: 'IDR',
  status: 'CONFIRMED',
  createdAt: '2026-08-28T08:00:00.000Z',
};

const BUYER_REQUEST: ServiceRequest = {
  id: 'request-api',
  buyerId: BUYER.id,
  requestType: 'OTHER',
  title: 'Kebutuhan Dokumentasi Acara',
  startAt: '2026-09-15T01:00:00.000Z',
  endAt: '2026-09-15T09:00:00.000Z',
  maxBudget: 3500000,
  currency: 'IDR',
  status: 'ON_AUCTION',
  createdAt: '2026-09-05T08:00:00.000Z',
};

const BUYER_WALLET: Wallet = {
  id: 'wallet-api',
  userId: BUYER.id,
  balance: 4250000,
  currency: 'IDR',
  createdAt: '2026-09-01T08:00:00.000Z',
  updatedAt: '2026-09-08T08:00:00.000Z',
};

function pageResult<T>(items: T[]) {
  return {
    items,
    meta: { page: 1, limit: 100, total: items.length, totalPages: items.length ? 1 : 0 },
  };
}

describe('DashboardPage Seller API mode', () => {
  afterEach(() => {
    TestBed.resetTestingModule();
  });

  it('loads the Seller summary from APIs instead of demo workspace data', async () => {
    const adminApi = {
      getDashboardSummary: jest.fn<AdminApiService['getDashboardSummary']>(),
      listAuctions: jest.fn<AdminApiService['listAuctions']>(),
      listNotifications: jest.fn<AdminApiService['listNotifications']>(),
    };
    const sellerApi = {
      listMyListings: jest.fn<SellerApiService['listMyListings']>(),
      listAvailabilities: jest.fn<SellerApiService['listAvailabilities']>(),
    };
    const marketApi = { listAuctions: jest.fn<MarketApiService['listAuctions']>() };
    const operationsApi = {
      listMyOrders: jest.fn<OperationsApiService['listMyOrders']>(),
      listMyRentals: jest.fn<OperationsApiService['listMyRentals']>(),
    };
    const financeApi = { getWallet: jest.fn<FinanceApiService['getWallet']>() };
    sellerApi.listMyListings.mockReturnValue(of(pageResult([ASSET])));
    sellerApi.listAvailabilities.mockReturnValue(of(pageResult([AVAILABILITY])));
    marketApi.listAuctions.mockReturnValue(of(pageResult([AUCTION])));
    operationsApi.listMyOrders.mockReturnValue(of(pageResult([])));
    operationsApi.listMyRentals.mockReturnValue(of(pageResult([RENTAL])));

    await TestBed.configureTestingModule({
      imports: [DashboardPage],
      providers: [
        {
          provide: CatalogIndexService,
          useValue: { all: () => of([]), categoryPhotos: () => of(new Map()) },
        },
        provideRouter([]),
        { provide: AdminApiService, useValue: adminApi },
        { provide: SellerApiService, useValue: sellerApi },
        { provide: MarketApiService, useValue: marketApi },
        { provide: OperationsApiService, useValue: operationsApi },
        { provide: FinanceApiService, useValue: financeApi },
        {
          provide: SessionService,
          useValue: {
            user: signal(SELLER),
            mode: signal<'api'>('api'),
            hasRole: (role: RoleName) => SELLER.roles.includes(role),
          },
        },
      ],
    }).compileComponents();

    const fixture = TestBed.createComponent(DashboardPage);
    fixture.detectChanges();

    expect(sellerApi.listMyListings).toHaveBeenCalledWith({ limit: 100 });
    expect(sellerApi.listAvailabilities).toHaveBeenCalledWith(ASSET.id);
    expect(marketApi.listAuctions).toHaveBeenCalledWith({
      auctionType: 'REVERSE',
      status: 'OPEN',
    });
    expect(fixture.componentInstance.sellerMetrics()).toEqual({
      actionRequired: 1,
      activeAssets: 1,
      availableSlots: 1,
      inProgress: 1,
      openOpportunities: 1,
    });
    expect(fixture.nativeElement.textContent).toContain(ASSET.name);
    expect(fixture.nativeElement.textContent).toContain(AUCTION.title);

    const listing = { ...ASSET, metadata: { imageUrl: '/images/marketplace/courier-service.jpg' } };
    fixture.componentInstance.sellerApiAssets.set([listing]);
    fixture.detectChanges();
    const image = fixture.nativeElement.querySelector(
      '.listing-tile .tile-photo img',
    ) as HTMLImageElement;
    expect(image.getAttribute('src')).toBe('/images/marketplace/thumbs/courier-service.jpg');
    expect(fixture.nativeElement.querySelector('.listing-tile')?.getAttribute('href')).toBe(
      '/assets/asset-api',
    );
    image.dispatchEvent(new Event('error'));
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.listing-tile .tile-photo img')).toBeNull();
    expect(fixture.componentInstance.sellerMetrics().activeAssets).toBe(1);
  });
});

describe('DashboardPage Admin API mode', () => {
  afterEach(() => {
    TestBed.resetTestingModule();
  });

  it('renders the administration queue and recent auctions from backend APIs', async () => {
    const summary: AdminDashboardSummary = {
      orders: {
        auctionOrdersByStatus: {},
        rentalOrdersByStatus: {},
      },
      actionQueue: {
        pendingVerifications: 2,
        pendingAssetApprovals: 3,
        openAuctions: 4,
        pendingAuctionOrders: 1,
        pendingRentalOrders: 1,
        pendingServiceRequests: 2,
        total: 13,
      },
    };
    const notifications: Notification[] = [
      {
        id: 'notification-unread',
        userId: ADMIN.id,
        type: 'LISTING_APPROVED',
        title: 'Perlu perhatian',
        message: 'Ada aktivitas baru.',
        createdAt: '2026-09-09T08:00:00.000Z',
      },
      {
        id: 'notification-read',
        userId: ADMIN.id,
        type: 'LISTING_APPROVED',
        title: 'Sudah dibaca',
        message: 'Aktivitas sebelumnya.',
        readAt: '2026-09-09T08:30:00.000Z',
        createdAt: '2026-09-09T07:00:00.000Z',
      },
    ];
    const adminApi = {
      getDashboardSummary: jest.fn<AdminApiService['getDashboardSummary']>(),
      listAuctions: jest.fn<AdminApiService['listAuctions']>(),
      listNotifications: jest.fn<AdminApiService['listNotifications']>(),
    };
    adminApi.getDashboardSummary.mockReturnValue(of(summary));
    adminApi.listAuctions.mockReturnValue(of(pageResult([AUCTION])));
    adminApi.listNotifications.mockReturnValue(of(pageResult(notifications)));

    await TestBed.configureTestingModule({
      imports: [DashboardPage],
      providers: [
        {
          provide: CatalogIndexService,
          useValue: { all: () => of([]), categoryPhotos: () => of(new Map()) },
        },
        provideRouter([]),
        { provide: AdminApiService, useValue: adminApi },
        {
          provide: SellerApiService,
          useValue: {
            listMyListings: jest.fn<SellerApiService['listMyListings']>(),
            listAvailabilities: jest.fn<SellerApiService['listAvailabilities']>(),
          },
        },
        {
          provide: MarketApiService,
          useValue: { listAuctions: jest.fn<MarketApiService['listAuctions']>() },
        },
        {
          provide: OperationsApiService,
          useValue: {
            listMyOrders: jest.fn<OperationsApiService['listMyOrders']>(),
            listMyRentals: jest.fn<OperationsApiService['listMyRentals']>(),
          },
        },
        {
          provide: FinanceApiService,
          useValue: { getWallet: jest.fn<FinanceApiService['getWallet']>() },
        },
        {
          provide: SessionService,
          useValue: {
            user: signal(ADMIN),
            mode: signal<'api'>('api'),
            hasRole: (role: RoleName) => ADMIN.roles.includes(role),
          },
        },
      ],
    }).compileComponents();

    const fixture = TestBed.createComponent(DashboardPage);
    fixture.detectChanges();

    expect(adminApi.getDashboardSummary).toHaveBeenCalled();
    expect(adminApi.listAuctions).toHaveBeenCalled();
    expect(adminApi.listNotifications).toHaveBeenCalled();
    expect(fixture.componentInstance.adminMetrics()).toEqual({
      pendingVerifications: 2,
      pendingListings: 3,
      runningAuctions: 4,
      unreadNotifications: 1,
    });
    expect(fixture.nativeElement.textContent).toContain('5');
    expect(fixture.nativeElement.textContent).toContain(AUCTION.title);
    const auctionLink = fixture.nativeElement.querySelector(
      '.admin-auction-list a.admin-auction-row',
    ) as HTMLAnchorElement | null;
    expect(auctionLink?.getAttribute('href')).toBe(`/auctions/${AUCTION.id}`);
  });
});

describe('DashboardPage Buyer API mode', () => {
  afterEach(() => {
    TestBed.resetTestingModule();
  });

  it('shows the Buyer next step, wallet, transactions, and requests from APIs', async () => {
    const pendingRental: RentalOrder = {
      ...RENTAL,
      status: 'PENDING_PAYMENT',
      asset: {
        id: ASSET.id,
        ownerId: SELLER.id,
        name: 'Ruang Meeting API',
        assetType: 'OTHER',
        status: 'ACTIVE',
        baseLocation: 'Jakarta Selatan',
      },
    };
    const pendingOrder = {
      id: 'order-1',
      buyerId: BUYER.id,
      vendorId: SELLER.id,
      amount: 900000,
      currency: 'IDR',
      status: 'PENDING_PAYMENT',
      createdAt: '2026-09-02T00:00:00.000Z',
    };
    const marketApi = {
      listAuctions: jest.fn<MarketApiService['listAuctions']>(),
      listMyServiceRequests: jest.fn<MarketApiService['listMyServiceRequests']>(),
    };
    const operationsApi = {
      listMyOrders: jest.fn<OperationsApiService['listMyOrders']>(),
      listMyRentals: jest.fn<OperationsApiService['listMyRentals']>(),
    };
    const financeApi = { getWallet: jest.fn<FinanceApiService['getWallet']>() };
    operationsApi.listMyOrders.mockReturnValue(of(pageResult([pendingOrder as never])));
    operationsApi.listMyRentals.mockReturnValue(of(pageResult([pendingRental])));
    marketApi.listMyServiceRequests.mockReturnValue(of(pageResult([BUYER_REQUEST])));
    financeApi.getWallet.mockReturnValue(of(BUYER_WALLET));

    await TestBed.configureTestingModule({
      imports: [DashboardPage],
      providers: [
        {
          provide: CatalogIndexService,
          useValue: { all: () => of([]), categoryPhotos: () => of(new Map()) },
        },
        provideRouter([]),
        {
          provide: AdminApiService,
          useValue: {
            getDashboardSummary: jest.fn<AdminApiService['getDashboardSummary']>(),
            listAuctions: jest.fn<AdminApiService['listAuctions']>(),
            listNotifications: jest.fn<AdminApiService['listNotifications']>(),
          },
        },
        { provide: MarketApiService, useValue: marketApi },
        { provide: OperationsApiService, useValue: operationsApi },
        { provide: FinanceApiService, useValue: financeApi },
        {
          provide: SellerApiService,
          useValue: {
            listMyListings: jest.fn<SellerApiService['listMyListings']>(),
            listAvailabilities: jest.fn<SellerApiService['listAvailabilities']>(),
          },
        },
        {
          provide: SessionService,
          useValue: {
            user: signal(BUYER),
            mode: signal<'api'>('api'),
            hasRole: (role: RoleName) => BUYER.roles.includes(role),
          },
        },
      ],
    }).compileComponents();

    const fixture = TestBed.createComponent(DashboardPage);
    fixture.detectChanges();

    expect(operationsApi.listMyOrders).toHaveBeenCalled();
    expect(operationsApi.listMyRentals).toHaveBeenCalled();
    expect(marketApi.listMyServiceRequests).toHaveBeenCalled();
    expect(financeApi.getWallet).toHaveBeenCalled();
    expect(fixture.componentInstance.buyerMetrics()).toEqual({
      activeRequests: 1,
      inProgress: 0,
      pendingPayments: 2,
      walletBalance: BUYER_WALLET.balance,
      walletCurrency: 'IDR',
    });
    expect(fixture.nativeElement.textContent).toContain('2 pesanan menunggu pembayaran');
    expect(fixture.nativeElement.textContent).toContain('Ruang Meeting API');
    expect(fixture.nativeElement.textContent).toContain(BUYER_REQUEST.title);
    expect(fixture.componentInstance.buyerActivities()[0]?.route).toEqual(['/orders', 'order-1']);
  });
});
