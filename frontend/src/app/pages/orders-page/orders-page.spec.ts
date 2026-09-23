import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { of } from 'rxjs';

import { Order, RentalOrder, RoleName, User } from '../../core/models';
import { NotificationRealtimeService } from '../../core/notification-realtime.service';
import { OperationsApiService } from '../../core/operations-api.service';
import { SessionService } from '../../core/session.service';
import { WorkspaceStoreService } from '../../core/workspace-store.service';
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
  const operations = jasmine.createSpyObj<OperationsApiService>('OperationsApiService', [
    'listMyOrders',
    'listMyRentals',
    'cancelOrder',
    'cancelRental',
    'completeOrder',
    'completeRental',
  ]);
  operations.listMyOrders.and.returnValue(of(pageResult(orders)));
  operations.listMyRentals.and.returnValue(of(pageResult(rentals)));
  operations.completeRental.and.callFake((id: string) =>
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
      { provide: WorkspaceStoreService, useValue: {} },
    ],
  }).compileComponents();

  const fixture = TestBed.createComponent(OrdersPage);
  fixture.detectChanges();
  return { fixture, operations };
}

describe('OrdersPage', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('treats an unpaid buyer order as requiring action', async () => {
    const { fixture } = await render(BUYER, [AUCTION_ORDER], [RENTAL_ORDER]);
    const component = fixture.componentInstance;
    const confirmedRental = component.items().find((item) => item.kind === 'RENTAL');

    expect(component.items()).toHaveSize(2);
    expect(component.filterCount('ACTION_REQUIRED')).toBe(1);
    expect(component.canPay(component.items()[0])).toBeTrue();
    expect(confirmedRental).toBeDefined();
    expect(component.detailRoute(confirmedRental!)).toEqual(['/orders/rentals', RENTAL_ORDER.id]);

    component.setFilter('ACTION_REQUIRED');
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelectorAll('.order-card')).toHaveSize(1);
    expect(fixture.nativeElement.textContent).toContain('Distribusi dokumen regional');
  });

  it('renders a buyer transaction summary, listing media, and receipt action', async () => {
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
    expect(element.querySelector('.orders-overview')?.textContent).toContain('2 pesanan tercatat');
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

  it('searches across order types and restores the complete list when filters are cleared', async () => {
    const { fixture } = await render(BUYER, [AUCTION_ORDER], [RENTAL_ORDER]);
    const component = fixture.componentInstance;

    component.searchTerm.set('Ruang Rapat');
    fixture.detectChanges();

    expect(component.hasActiveFilters()).toBeTrue();
    expect(component.filteredItems()).toHaveSize(1);
    expect(fixture.nativeElement.querySelectorAll('.order-card')).toHaveSize(1);
    expect(fixture.nativeElement.textContent).toContain('Menampilkan 1 dari 2 pesanan');

    component.kindFilter.set('AUCTION');
    fixture.detectChanges();
    expect(component.filteredItems()).toHaveSize(0);
    expect(fixture.nativeElement.textContent).toContain('Tidak ada pesanan yang cocok');

    component.clearFilters();
    fixture.detectChanges();
    expect(component.hasActiveFilters()).toBeFalse();
    expect(component.filteredItems()).toHaveSize(2);
  });

  it('routes confirmed seller fulfillment through the order detail', async () => {
    const { fixture } = await render(SELLER, [], [RENTAL_ORDER]);
    const component = fixture.componentInstance;
    const item = component.items()[0];

    expect(component.filterCount('ACTION_REQUIRED')).toBe(1);
    expect(component.canComplete(item)).toBeTrue();
    expect(fixture.nativeElement.textContent).toContain('Pesanan masuk');
    expect(fixture.nativeElement.textContent).not.toContain('Tandai selesai');
    expect(fixture.nativeElement.textContent).toContain('Tinjau pemenuhan');
    expect(fixture.nativeElement.textContent).toContain('Buyer membayar');
    expect(component.sellerFulfillmentPosition(item)).toBe(2);
    expect(component.sellerDetailActionLabel(item)).toBe('Tinjau pemenuhan');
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
    expect(component.sellerDetailActionLabel(component.items()[1])).toBe('Tinjau pesanan');
    expect(component.sellerDetailActionLabel(component.items()[2])).toBe('Lihat hasil');
    expect(fixture.nativeElement.textContent).toContain(
      'Pesanan yang perlu tindakan ditampilkan lebih dulu.',
    );
  });

  it('does not allow a buyer to complete a confirmed auction order', async () => {
    const { fixture } = await render(BUYER, [{ ...AUCTION_ORDER, status: 'CONFIRMED' }], []);
    const component = fixture.componentInstance;

    expect(component.canComplete(component.items()[0])).toBeFalse();
    expect(fixture.nativeElement.textContent).not.toContain('Tandai selesai');
  });

  it('does not flag future seller fulfillment as requiring completion yet', async () => {
    const futureRental: RentalOrder = {
      ...RENTAL_ORDER,
      bookingEndAt: '2099-07-26T10:00:00.000Z',
    };
    const { fixture } = await render(SELLER, [], [futureRental]);
    const component = fixture.componentInstance;

    expect(component.filterCount('ACTION_REQUIRED')).toBe(0);
    expect(component.canComplete(component.items()[0])).toBeFalse();
    expect(fixture.nativeElement.textContent).toContain('Penyelesaian tersedia setelah');
    expect(fixture.nativeElement.textContent).not.toContain('Tandai selesai');
  });
});
