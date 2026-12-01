import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { of, Subject } from 'rxjs';

import { Order, RentalOrder, RoleName, User } from '../../core/models';
import { NotificationRealtimeService } from '../../core/notification-realtime.service';
import { OperationsApiService, OrderWorkspaceFilters } from '../../core/operations-api.service';
import { SessionService } from '../../core/session.service';
import { OrdersPage } from './orders-page';

const BUYER: User = {
  id: 'buyer-1',
  name: 'Buyer Satu',
  email: 'buyer@example.test',
  verificationStatus: 'VERIFIED',
  status: 'ACTIVE',
  roles: ['BUYER'],
};

const SELLER: User = {
  id: 'seller-1',
  name: 'Seller Satu',
  email: 'seller@example.test',
  verificationStatus: 'VERIFIED',
  status: 'ACTIVE',
  roles: ['VENDOR'],
};

const AUCTION_ORDER: Order = {
  id: 'order-1',
  orderType: 'REVERSE_AUCTION',
  auctionId: 'auction-1',
  winningBidId: 'bid-1',
  buyerId: BUYER.id,
  vendorId: SELLER.id,
  serviceRequestId: 'request-1',
  bookingStartAt: '2026-07-25T01:00:00.000Z',
  bookingEndAt: '2026-07-25T09:00:00.000Z',
  amount: 420000,
  currency: 'IDR',
  status: 'PENDING_PAYMENT',
  createdAt: '2026-07-22T08:00:00.000Z',
  vendor: SELLER,
  serviceRequest: {
    id: 'request-1',
    buyerId: BUYER.id,
    requestType: 'OTHER',
    title: 'Distribusi dokumen regional',
    status: 'CLOSED',
    startAt: '2026-07-25T01:00:00.000Z',
    endAt: '2026-07-25T09:00:00.000Z',
    maxBudget: 500000,
    currency: 'IDR',
  },
};

const RENTAL_ORDER: RentalOrder = {
  id: 'rental-1',
  buyerId: BUYER.id,
  vendorId: SELLER.id,
  assetId: 'asset-1',
  availabilityId: 'availability-1',
  bookingStartAt: '2026-07-26T02:00:00.000Z',
  bookingEndAt: '2026-07-26T10:00:00.000Z',
  priceAmount: 650000,
  currency: 'IDR',
  status: 'CONFIRMED',
  createdAt: '2026-07-21T08:00:00.000Z',
  buyer: BUYER,
  vendor: SELLER,
  asset: {
    id: 'asset-1',
    ownerId: SELLER.id,
    name: 'Ruang Rapat Nusantara',
    assetType: 'OTHER',
    status: 'ACTIVE',
    baseLocation: 'Jakarta',
  },
};

function pageResult<T>(items: T[]) {
  return {
    items,
    meta: { page: 1, limit: 50, total: items.length, totalPages: items.length ? 1 : 0 },
  };
}

async function render(user: User, orders: Order[], rentals: RentalOrder[]) {
  const operations = {
    listMyOrderWorkspace: jest.fn<OperationsApiService['listMyOrderWorkspace']>(),
    listMyOrders: jest.fn<OperationsApiService['listMyOrders']>(),
    listMyRentals: jest.fn<OperationsApiService['listMyRentals']>(),
    cancelOrder: jest.fn<OperationsApiService['cancelOrder']>(),
    cancelRental: jest.fn<OperationsApiService['cancelRental']>(),
    completeOrder: jest.fn<OperationsApiService['completeOrder']>(),
    completeRental: jest.fn<OperationsApiService['completeRental']>(),
  };
  const workspaceItems = [
    ...orders.map((order) => ({ kind: 'AUCTION' as const, order })),
    ...rentals.map((rental) => ({ kind: 'RENTAL' as const, rental })),
  ];
  const sellerView = user.roles.includes('VENDOR');
  const requiresAction = (item: (typeof workspaceItems)[number]) => {
    const entity = item.kind === 'AUCTION' ? item.order : item.rental;
    if (!sellerView) return entity.status === 'PENDING_PAYMENT';
    return (
      entity.status === 'CONFIRMED' &&
      ((item.kind === 'RENTAL' && !item.rental.sellerAcknowledgedAt) ||
        !entity.bookingEndAt ||
        new Date(entity.bookingEndAt).getTime() <= Date.now())
    );
  };
  const entityOf = (item: (typeof workspaceItems)[number]) =>
    item.kind === 'AUCTION' ? item.order : item.rental;

  operations.listMyOrderWorkspace.mockImplementation((filters: OrderWorkspaceFilters = {}) => {
    const query = filters.query?.trim().toLocaleLowerCase('id-ID') || '';
    const scoped = workspaceItems.filter((item) => {
      if (filters.kind && filters.kind !== 'ALL' && item.kind !== filters.kind) return false;
      if (!query) return true;
      const entity = entityOf(item);
      const searchable =
        item.kind === 'AUCTION'
          ? [
              entity.id,
              item.order.serviceRequest?.title,
              item.order.vendor?.name,
              item.order.buyer?.name,
            ]
          : [entity.id, item.rental.asset?.name, item.rental.vendor?.name, item.rental.buyer?.name];
      return searchable.some((value) => value?.toLocaleLowerCase('id-ID').includes(query));
    });
    const statusMatches = (item: (typeof workspaceItems)[number]) => {
      const status = entityOf(item).status;
      if (!filters.statusGroup || filters.statusGroup === 'ALL') return true;
      if (filters.statusGroup === 'ACTION_REQUIRED') return requiresAction(item);
      if (filters.statusGroup === 'IN_PROGRESS') {
        return status === 'PENDING_PAYMENT' || status === 'CONFIRMED';
      }
      if (filters.statusGroup === 'COMPLETED') return status === 'COMPLETED';
      return status === 'CANCELLED';
    };
    const priority = (item: (typeof workspaceItems)[number]) => {
      const status = entityOf(item).status;
      if (requiresAction(item)) return 0;
      if (status === 'CONFIRMED') return 1;
      if (status === 'PENDING_PAYMENT') return sellerView ? 2 : 0;
      if (status === 'COMPLETED') return 3;
      return 4;
    };
    const sorted = scoped.filter(statusMatches).sort((left, right) => {
      const leftEntity = entityOf(left);
      const rightEntity = entityOf(right);
      if (filters.sort === 'AMOUNT_DESC') {
        const leftAmount = left.kind === 'AUCTION' ? left.order.amount : left.rental.priceAmount;
        const rightAmount =
          right.kind === 'AUCTION' ? right.order.amount : right.rental.priceAmount;
        return rightAmount - leftAmount;
      }
      if (filters.sort === 'SERVICE_ASC') {
        return (
          new Date(leftEntity.bookingStartAt || 0).getTime() -
          new Date(rightEntity.bookingStartAt || 0).getTime()
        );
      }
      if (filters.sort === 'NEWEST') {
        return new Date(rightEntity.createdAt).getTime() - new Date(leftEntity.createdAt).getTime();
      }
      return (
        priority(left) - priority(right) ||
        new Date(rightEntity.createdAt).getTime() - new Date(leftEntity.createdAt).getTime()
      );
    });
    const page = filters.page || 1;
    const limit = filters.limit || 6;
    const pageItems = sorted.slice((page - 1) * limit, page * limit);
    const scopedStatuses = scoped.map(entityOf);

    return of({
      items: pageItems,
      meta: {
        page,
        limit,
        total: sorted.length,
        totalPages: Math.ceil(sorted.length / limit),
      },
      facets: {
        all: scoped.length,
        actionRequired: scoped.filter(requiresAction).length,
        inProgress: scopedStatuses.filter((item) =>
          ['PENDING_PAYMENT', 'CONFIRMED'].includes(item.status),
        ).length,
        completed: scopedStatuses.filter((item) => item.status === 'COMPLETED').length,
        cancelled: scopedStatuses.filter((item) => item.status === 'CANCELLED').length,
      },
    });
  });
  operations.listMyOrders.mockReturnValue(of(pageResult(orders)));
  operations.listMyRentals.mockReturnValue(of(pageResult(rentals)));
  operations.completeRental.mockImplementation((id: string) =>
    of({
      ...(rentals.find((rental) => rental.id === id) || RENTAL_ORDER),
      status: 'COMPLETED',
    }),
  );

  const session = {
    user: signal(user),
    mode: signal<'api'>('api'),
    hasRole: (role: RoleName) => user.roles.includes(role),
  };

  await TestBed.configureTestingModule({
    imports: [OrdersPage],
    providers: [
      provideRouter([]),
      { provide: OperationsApiService, useValue: operations },
      {
        provide: NotificationRealtimeService,
        useValue: {
          connected: signal(true),
          latestNotification: signal(null),
        },
      },
      { provide: SessionService, useValue: session },
    ],
  }).compileComponents();

  const fixture = TestBed.createComponent(OrdersPage);
  fixture.detectChanges();
  return { fixture, operations };
}

describe('OrdersPage', () => {
  afterEach(() => {
    TestBed.resetTestingModule();
  });

  it('treats an unpaid buyer order as requiring action', async () => {
    const { fixture } = await render(BUYER, [AUCTION_ORDER], [RENTAL_ORDER]);
    const component = fixture.componentInstance;
    const confirmedRental = component.items().find((item) => item.kind === 'RENTAL');

    expect(component.items()).toHaveLength(2);
    expect(component.filterCount('ACTION_REQUIRED')).toBe(1);
    expect(component.canPay(component.items()[0])).toBe(true);
    expect(confirmedRental).toBeDefined();
    expect(component.detailRoute(confirmedRental!)).toEqual(['/orders/rentals', RENTAL_ORDER.id]);

    component.setFilter('ACTION_REQUIRED');
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelectorAll('.order-card')).toHaveLength(1);
    expect(fixture.nativeElement.textContent).toContain('Distribusi dokumen regional');
  });

  it('renders a buyer transaction summary, produk media, and receipt action', async () => {
    const rentalWithImage: RentalOrder = {
      ...RENTAL_ORDER,
      asset: {
        ...RENTAL_ORDER.asset!,
        metadata: { imageUrl: 'https://example.test/meeting-room.jpg' },
      },
    };
    const { fixture } = await render(BUYER, [AUCTION_ORDER], [rentalWithImage]);
    const component = fixture.componentInstance;
    const rentalItem = component.items().find((item) => item.kind === 'RENTAL')!;
    const element = fixture.nativeElement as HTMLElement;

    expect(component.overview()).toEqual({
      total: 2,
      actionRequired: 1,
      inProgress: 2,
      completed: 0,
    });
    // Counts live in the status tabs; no separate summary band repeats them.
    expect(element.querySelector('.orders-overview')).toBeNull();
    expect(element.querySelector('.status-tabs')?.textContent).toContain('2');
    expect(component.itemImageUrl(rentalItem)).toBe('https://example.test/meeting-room.jpg');
    expect(component.receiptRoute(rentalItem)).toEqual([
      '/orders/rentals',
      RENTAL_ORDER.id,
      'receipt',
    ]);
    expect(element.querySelector('.receipt-link')?.getAttribute('href')).toBe(
      '/orders/rentals/rental-1/receipt',
    );

    component.markItemImageBroken(rentalItem);
    expect(component.itemImageUrl(rentalItem)).toBeNull();
  });

  it('shows the amount paid with the deposit, and the rent and deposit apart', async () => {
    const withDeposit: RentalOrder = { ...RENTAL_ORDER, priceAmount: 250000, depositAmount: 50000 };
    const { fixture } = await render(BUYER, [], [withDeposit]);
    const price = (fixture.nativeElement as HTMLElement).querySelector('.order-price')!;
    const text = price.textContent!.replace(/\s+/g, ' ');

    expect(price.querySelector('span')?.textContent).toBe('Total pembayaran');
    expect(price.querySelector('strong')?.textContent).toMatch(/Rp\s*300\.000/);
    expect(text).toMatch(/Sewa Rp\s*250\.000 \+ deposit Rp\s*50\.000/);
  });

  it('shows no deposit line when the order has none', async () => {
    const { fixture } = await render(BUYER, [], [RENTAL_ORDER]);
    const price = (fixture.nativeElement as HTMLElement).querySelector('.order-price')!;

    expect(price.querySelector('strong')?.textContent).toMatch(/Rp\s*650\.000/);
    expect(price.querySelector('.price-breakdown')).toBeNull();
  });

  it('searches across order types and restores the complete list when filters are cleared', async () => {
    const { fixture } = await render(BUYER, [AUCTION_ORDER], [RENTAL_ORDER]);
    const component = fixture.componentInstance;

    component.searchTerm.set('Ruang Rapat');
    component.load();
    fixture.detectChanges();

    expect(component.hasActiveFilters()).toBe(true);
    expect(component.filteredItems()).toHaveLength(1);
    expect(fixture.nativeElement.querySelectorAll('.order-card')).toHaveLength(1);
    expect(fixture.nativeElement.querySelector('.results-summary p').textContent.trim()).toBe(
      '1 pesanan',
    );

    component.updateKind('AUCTION');
    fixture.detectChanges();
    expect(component.filteredItems()).toHaveLength(0);
    expect(fixture.nativeElement.textContent).toContain('Tidak ada pesanan yang cocok');

    component.clearFilters();
    fixture.detectChanges();
    expect(component.hasActiveFilters()).toBe(false);
    expect(component.filteredItems()).toHaveLength(2);
  });

  it('routes confirmed seller fulfillment through the order detail', async () => {
    const { fixture } = await render(SELLER, [], [RENTAL_ORDER]);
    const component = fixture.componentInstance;
    const item = component.items()[0];

    expect(component.filterCount('ACTION_REQUIRED')).toBe(1);
    expect(component.canComplete(item)).toBe(true);
    expect(fixture.nativeElement.textContent).toContain('Pesanan masuk');
    expect(fixture.nativeElement.textContent).not.toContain('Tandai selesai');
    expect(fixture.nativeElement.textContent).toContain('Konfirmasi kesiapan');
    expect(component.sellerFulfillmentPosition(item)).toBe(2);
    expect(component.sellerDetailActionLabel(item)).toBe('Konfirmasi kesiapan');
    expect(component.detailRoute(item)).toEqual(['/orders/rentals', RENTAL_ORDER.id]);
  });

  it('prioritizes seller orders that are ready for fulfillment', async () => {
    const completedRental: RentalOrder = {
      ...RENTAL_ORDER,
      id: 'rental-completed',
      status: 'COMPLETED',
      createdAt: '2026-07-28T08:00:00.000Z',
    };
    const { fixture } = await render(SELLER, [AUCTION_ORDER], [completedRental, RENTAL_ORDER]);
    const component = fixture.componentInstance;

    expect(component.items().map((item) => item.id)).toEqual([
      RENTAL_ORDER.id,
      AUCTION_ORDER.id,
      completedRental.id,
    ]);
    expect(component.sellerFulfillmentPosition(component.items()[2])).toBe(4);
    expect(component.sellerDetailActionLabel(component.items()[1])).toBe('Periksa pesanan');
    expect(component.sellerDetailActionLabel(component.items()[2])).toBe('Lihat hasil');
    expect(fixture.nativeElement.textContent).toContain(
      'Pesanan yang perlu tindakan ditampilkan lebih dulu.',
    );
  });

  it('does not allow a buyer to complete a confirmed auction order', async () => {
    const { fixture } = await render(BUYER, [{ ...AUCTION_ORDER, status: 'CONFIRMED' }], []);
    const component = fixture.componentInstance;

    expect(component.canComplete(component.items()[0])).toBe(false);
    expect(fixture.nativeElement.textContent).not.toContain('Tandai selesai');
  });

  it('does not flag acknowledged future seller fulfillment as requiring completion yet', async () => {
    const futureRental: RentalOrder = {
      ...RENTAL_ORDER,
      bookingEndAt: '2099-07-26T10:00:00.000Z',
      sellerAcknowledgedAt: '2026-10-14T03:00:00Z',
    };
    const { fixture } = await render(SELLER, [], [futureRental]);
    const component = fixture.componentInstance;

    expect(component.filterCount('ACTION_REQUIRED')).toBe(0);
    expect(component.canComplete(component.items()[0])).toBe(false);
    expect(fixture.nativeElement.textContent).toContain('Penyelesaian tersedia setelah');
    expect(fixture.nativeElement.textContent).not.toContain('Tandai selesai');
  });

  it('flags future paid rentals awaiting readiness as requiring seller action, not completion', async () => {
    const { fixture } = await render(
      SELLER,
      [],
      [{ ...RENTAL_ORDER, bookingEndAt: '2099-07-26T10:00:00Z' }],
    );
    const component = fixture.componentInstance;
    expect(component.filterCount('ACTION_REQUIRED')).toBe(1);
    expect(component.needsSellerReadiness(component.items()[0])).toBe(true);
    expect(component.canComplete(component.items()[0])).toBe(false);
    expect(fixture.nativeElement.textContent).toContain('Konfirmasi kesiapan');
  });

  it('prevents Seller from cancelling a grouped auction order and cancels prior load on filter switch', async () => {
    const groupedOrder: Order = { ...AUCTION_ORDER, orderGroupId: 'group-1' };
    const { fixture, operations } = await render(SELLER, [groupedOrder], []);
    const component = fixture.componentInstance;

    expect(component.canCancel(component.items()[0])).toBe(false);

    const inflight = new Subject<ReturnType<typeof pageResult>>();
    operations.listMyOrderWorkspace.mockReturnValueOnce(inflight.asObservable() as never);
    component.setFilter('IN_PROGRESS');
    expect(inflight.observed).toBe(true);

    operations.listMyOrderWorkspace.mockReturnValueOnce(
      of({
        items: [],
        meta: { page: 1, limit: 6, total: 0, totalPages: 0 },
        facets: { all: 0, actionRequired: 0, inProgress: 0, completed: 0, cancelled: 0 },
      }),
    );
    component.setFilter('COMPLETED');
    expect(inflight.observed).toBe(false);
  });
});
