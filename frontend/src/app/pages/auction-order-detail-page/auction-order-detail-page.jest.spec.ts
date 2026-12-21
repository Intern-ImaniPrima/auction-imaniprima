import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { signal } from '@angular/core';
import type { WritableSignal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute, provideRouter } from '@angular/router';
import { of, throwError } from 'rxjs';
import { TrackingApiService } from '../../core/tracking-api.service';

import { FinanceApiService } from '../../core/finance-api.service';
import { BookingPolicy, Notification, Order, User } from '../../core/models';
import { NotificationRealtimeService } from '../../core/notification-realtime.service';
import { OperationsApiService } from '../../core/operations-api.service';
import { SessionService } from '../../core/session.service';
import { AuctionOrderDetailPage } from './auction-order-detail-page';

const ADMIN: User = {
  id: 'admin-order-1',
  name: 'Admin Operasional',
  email: 'admin@example.test',
  verificationStatus: 'VERIFIED',
  status: 'ACTIVE',
  roles: ['ADMIN'],
};

const SELLER: User = {
  id: 'seller-1',
  name: 'Seller Operasional',
  email: 'seller@example.test',
  verificationStatus: 'VERIFIED',
  status: 'ACTIVE',
  roles: ['VENDOR'],
};

const ORDER: Order = {
  id: 'order-auction-1',
  orderType: 'REVERSE_AUCTION',
  auctionId: 'auction-1',
  winningBidId: 'bid-1',
  serviceRequestId: 'request-1',
  buyerId: 'buyer-1',
  vendorId: 'seller-1',
  bookingStartAt: '2026-08-10T01:00:00.000Z',
  bookingEndAt: '2026-08-10T10:00:00.000Z',
  amount: 850000,
  currency: 'IDR',
  status: 'PENDING_PAYMENT',
  paymentExpiresAt: '2026-08-05T10:00:00.000Z',
  createdAt: '2026-08-04T10:00:00.000Z',
  buyer: {
    id: 'buyer-1',
    name: 'Buyer Operasional',
    email: 'buyer@example.test',
    verificationStatus: 'VERIFIED',
  },
  vendor: {
    id: 'seller-1',
    name: 'Seller Operasional',
    email: 'seller@example.test',
    verificationStatus: 'VERIFIED',
  },
  auction: {
    id: 'auction-1',
    title: 'Pengadaan kendaraan operasional',
    auctionType: 'REVERSE',
    status: 'CLOSED',
    startAt: '2026-08-02T10:00:00.000Z',
    endAt: '2026-08-03T10:00:00.000Z',
  },
  serviceRequest: {
    id: 'request-1',
    buyerId: 'buyer-1',
    requestType: 'VEHICLE',
    title: 'Pengadaan kendaraan operasional',
    status: 'CLOSED',
    startAt: '2026-08-10T01:00:00.000Z',
    endAt: '2026-08-12T10:00:00.000Z',
    maxBudget: 1000000,
    currency: 'IDR',
  },
};

describe('AuctionOrderDetailPage order operations', () => {
  let fixture: ComponentFixture<AuctionOrderDetailPage>;
  let operationsApi: {
    [
      K in 'getOrder' | 'cancelOrder' | 'completeOrder' | 'acknowledgeOrder' | 'listOrderChanges'
    ]: jest.Mock<OperationsApiService[K]>;
  };
  let financeApi: {
    getWallet: jest.Mock<FinanceApiService['getWallet']>;
    topUp: jest.Mock<FinanceApiService['topUp']>;
    pay: jest.Mock<FinanceApiService['pay']>;
    getBookingPolicy: jest.Mock<FinanceApiService['getBookingPolicy']>;
  };
  let sessionUser: WritableSignal<User>;

  beforeEach(async () => {
    jest.useRealTimers();
    sessionUser = signal(ADMIN);
    financeApi = {
      getWallet: jest.fn<FinanceApiService['getWallet']>(),
      topUp: jest.fn<FinanceApiService['topUp']>(),
      pay: jest.fn<FinanceApiService['pay']>(),
      getBookingPolicy: jest
        .fn<FinanceApiService['getBookingPolicy']>()
        .mockReturnValue(of({ paymentSimulationMode: 'WALLET' } as BookingPolicy)),
    };
    operationsApi = {
      getOrder: jest.fn<OperationsApiService['getOrder']>(),
      cancelOrder: jest.fn<OperationsApiService['cancelOrder']>(),
      completeOrder: jest.fn<OperationsApiService['completeOrder']>(),
      acknowledgeOrder: jest.fn<OperationsApiService['acknowledgeOrder']>(),
      listOrderChanges: jest.fn<OperationsApiService['listOrderChanges']>(),
    };
    operationsApi.getOrder.mockReturnValue(of(ORDER));
    operationsApi.listOrderChanges.mockReturnValue(of({ order: ORDER, items: [] }));
    operationsApi.cancelOrder.mockReturnValue(
      of({ ...ORDER, status: 'CANCELLED', cancelledAt: '2026-08-04T10:15:00.000Z' }),
    );
    operationsApi.completeOrder.mockReturnValue(
      of({ ...ORDER, status: 'COMPLETED', completedAt: '2026-08-04T11:15:00.000Z' }),
    );

    await TestBed.configureTestingModule({
      imports: [AuctionOrderDetailPage],
      providers: [
        provideRouter([]),
        {
          provide: ActivatedRoute,
          useValue: { snapshot: { paramMap: { get: () => ORDER.id } } },
        },
        {
          provide: FinanceApiService,
          useValue: financeApi,
        },
        {
          provide: NotificationRealtimeService,
          useValue: {
            connected: signal(true),
            latestNotification: signal<Notification | null>(null),
          },
        },
        {
          provide: TrackingApiService,
          useValue: {
            forOrder: () =>
              of({
                ...{
                  items: [],
                  meta: { page: 1, limit: 50, total: 0, totalPages: 0 },
                  pollAfterSeconds: 5,
                  source: 'SIMULATED',
                  isLiveGps: false,
                },
                state: 'NOT_CONFIGURED',
              }),
          },
        },
        { provide: OperationsApiService, useValue: operationsApi },
        {
          provide: SessionService,
          useValue: { user: sessionUser, mode: signal<'api'>('api') },
        },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(AuctionOrderDetailPage);
    fixture.detectChanges();
  });

  afterEach(() => {
    TestBed.resetTestingModule();
    jest.useRealTimers();
  });
  it.each(['CONFIRMED', 'COMPLETED'] as const)(
    'exposes one receipt action per role for a paid %s order',
    (status) => {
      for (const identity of [
        ADMIN,
        SELLER,
        { ...SELLER, id: ORDER.buyerId, roles: ['BUYER'] as User['roles'] },
      ]) {
        sessionUser.set(identity);
        fixture.componentInstance.order.set({ ...ORDER, status });
        fixture.detectChanges();
        const links = fixture.nativeElement.querySelectorAll(
          `a[href="/orders/${ORDER.id}/receipt"]`,
        );
        expect(links.length).toBe(1);
        expect(links[0].textContent.trim()).toBe('Bukti transaksi');
      }
    },
  );

  it('lets only the assigned Seller acknowledge a paid reverse order once', () => {
    const component = fixture.componentInstance;
    sessionUser.set(SELLER);
    component.order.set({ ...ORDER, status: 'CONFIRMED' });
    operationsApi.acknowledgeOrder.mockReturnValue(
      of({
        ...ORDER,
        status: 'CONFIRMED',
        sellerAcknowledgedAt: '2026-10-16T07:00:00Z',
        sellerAcknowledgementNote: 'Operator siap.',
      }),
    );
    component.acknowledgementNote = ' Operator siap. ';
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('#reverse-readiness-note')).not.toBeNull();
    component.acknowledgeReadiness();
    fixture.detectChanges();
    expect(operationsApi.acknowledgeOrder).toHaveBeenCalledWith(ORDER.id, 'Operator siap.');
    expect(fixture.nativeElement.querySelector('#reverse-readiness-note')).toBeNull();
    expect(fixture.nativeElement.querySelector('.readiness-status').textContent).toContain(
      'Operator siap.',
    );
    component.acknowledgeReadiness();
    expect(operationsApi.acknowledgeOrder).toHaveBeenCalledTimes(1);
    expect(component.order()?.amount).toBe(ORDER.amount);
    expect(component.order()?.bookingStartAt).toBe(ORDER.bookingStartAt);
  });

  it('does not expose readiness mutation to Buyer, Admin, another Seller or unpaid orders', () => {
    const component = fixture.componentInstance;
    component.order.set({ ...ORDER, status: 'CONFIRMED' });
    for (const identity of [
      ADMIN,
      { ...SELLER, id: 'another-seller' },
      { ...SELLER, id: ORDER.buyerId, roles: ['BUYER'] as User['roles'] },
    ]) {
      sessionUser.set(identity);
      fixture.detectChanges();
      expect(fixture.nativeElement.querySelector('#reverse-readiness-note')).toBeNull();
      component.acknowledgeReadiness();
    }
    sessionUser.set(SELLER);
    component.order.set(ORDER);
    component.acknowledgeReadiness();
    expect(operationsApi.acknowledgeOrder).not.toHaveBeenCalled();
  });

  it('preserves the readiness form after a network failure and rejects an oversized note', () => {
    const component = fixture.componentInstance;
    sessionUser.set(SELLER);
    component.order.set({ ...ORDER, status: 'CONFIRMED' });
    component.acknowledgementNote = 'x'.repeat(501);
    component.acknowledgeReadiness();
    expect(operationsApi.acknowledgeOrder).not.toHaveBeenCalled();
    operationsApi.acknowledgeOrder.mockReturnValue(
      throwError(() => ({ error: { message: 'Coba kembali.' } })),
    );
    component.acknowledgementNote = 'Operator siap.';
    component.acknowledgeReadiness();
    fixture.detectChanges();
    expect(component.acknowledgementBusy()).toBe(false);
    expect(component.order()?.sellerAcknowledgedAt).toBeFalsy();
    expect(fixture.nativeElement.querySelector('#reverse-readiness-note')).not.toBeNull();
  });

  it('shows both parties and lets an admin cancel a pending-payment order', () => {
    const component = fixture.componentInstance;

    expect(component.isAdmin()).toBe(true);
    expect(component.canCancel()).toBe(true);
    expect(fixture.nativeElement.textContent).toContain('Pengawasan Admin');
    expect(fixture.nativeElement.textContent).toContain('Buyer Operasional');
    expect(fixture.nativeElement.textContent).toContain('Seller Operasional');
    expect(fixture.nativeElement.querySelector('.back-link').getAttribute('href')).toBe(
      '/admin?section=orders',
    );

    component.requestOrderAction('CANCEL');
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Batalkan pesanan ini?');

    component.confirmOrderAction({
      action: 'CANCEL',
      reason: 'Jadwal layanan tidak lagi tersedia.',
    });
    fixture.detectChanges();

    expect(operationsApi.cancelOrder).toHaveBeenCalledTimes(1);
    expect(operationsApi.cancelOrder).toHaveBeenCalledWith(
      ORDER.id,
      'Jadwal layanan tidak lagi tersedia.',
    );
    expect(component.order()?.status).toBe('CANCELLED');
    expect(component.notice()).toBe('Pesanan reverse auction berhasil dibatalkan.');
  });

  it('forwards the admin fulfillment note when completing an order', () => {
    const component = fixture.componentInstance;
    component.order.set({ ...ORDER, status: 'CONFIRMED' });
    fixture.detectChanges();

    component.requestOrderAction('COMPLETE');
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent).toContain('Catatan pelaksanaan');
    component.confirmOrderAction({
      action: 'COMPLETE',
      completionNote: 'Layanan telah diperiksa dan dipenuhi sesuai kontrak.',
    });

    expect(operationsApi.completeOrder).toHaveBeenCalledTimes(1);
    expect(operationsApi.completeOrder).toHaveBeenCalledWith(
      ORDER.id,
      'Layanan telah diperiksa dan dipenuhi sesuai kontrak.',
    );
  });

  it('shows the buyer and lets the selected seller complete fulfillment', () => {
    const component = fixture.componentInstance;
    sessionUser.set(SELLER);
    component.order.set({
      ...ORDER,
      status: 'CONFIRMED',
      confirmedAt: '2026-08-04T10:30:00.000Z',
    });
    fixture.detectChanges();

    expect(component.isSeller()).toBe(true);
    expect(component.canComplete()).toBe(true);
    expect(component.stepState('PAYMENT')).toBe('complete');
    expect(component.stepState('FULFILLMENT')).toBe('active');
    expect(fixture.nativeElement.querySelector('.back-link').getAttribute('href')).toBe('/orders');
    expect(fixture.nativeElement.textContent).toContain('Pesanan siap diselesaikan');
    expect(fixture.nativeElement.textContent).toContain('Buyer Operasional');
    expect(fixture.nativeElement.textContent).toContain('buyer@example.test');
    expect(fixture.nativeElement.textContent).toContain('Tandai layanan selesai');

    component.requestOrderAction('COMPLETE');
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Catatan pelaksanaan');

    component.confirmOrderAction({
      action: 'COMPLETE',
      completionNote: 'Pengiriman telah diterima buyer sesuai jadwal dan spesifikasi.',
    });
    fixture.detectChanges();

    expect(operationsApi.completeOrder).toHaveBeenCalledTimes(1);
    expect(operationsApi.completeOrder).toHaveBeenCalledWith(
      ORDER.id,
      'Pengiriman telah diterima buyer sesuai jadwal dan spesifikasi.',
    );
    expect(component.order()?.status).toBe('COMPLETED');
    expect(component.notice()).toBe('Pesanan reverse auction berhasil diselesaikan.');
  });

  it('keeps seller completion visible but locked until the booking ends', () => {
    const component = fixture.componentInstance;
    sessionUser.set(SELLER);
    component.order.set({
      ...ORDER,
      status: 'CONFIRMED',
      bookingEndAt: '2099-08-12T10:00:00.000Z',
      confirmedAt: '2026-08-04T10:30:00.000Z',
    });
    fixture.detectChanges();

    const completeButton = fixture.nativeElement.querySelector('.admin-complete');
    expect(component.canComplete()).toBe(false);
    expect(component.completionReadiness().blockReason).toBe('SCHEDULE');
    expect(completeButton).not.toBeNull();
    expect(completeButton.disabled).toBe(true);
    expect(fixture.nativeElement.textContent).toContain('Layanan masih terjadwal');
    expect(fixture.nativeElement.textContent).toContain('Dapat diselesaikan setelah');

    component.requestOrderAction('COMPLETE');
    expect(component.orderConfirmation()).toBeNull();
    expect(operationsApi.completeOrder).not.toHaveBeenCalled();
  });

  it('offers a retry when the order API is temporarily unavailable', () => {
    const component = fixture.componentInstance;
    operationsApi.getOrder.mockReturnValue(
      throwError(() => ({ error: { message: 'Pesanan sedang tidak tersedia.' } })),
    );

    component.retryLoad();
    fixture.detectChanges();

    expect(component.loadFailed()).toBe(true);
    expect(fixture.nativeElement.textContent).toContain('Detail pesanan belum dapat dimuat');
    expect(fixture.nativeElement.textContent).not.toContain('Pesanan tidak ditemukan');

    operationsApi.getOrder.mockReturnValue(of(ORDER));
    fixture.nativeElement.querySelector('.load-failure button').click();
    fixture.detectChanges();

    expect(component.loadFailed()).toBe(false);
    expect(component.order()?.id).toBe(ORDER.id);
    expect(fixture.nativeElement.textContent).toContain('Pengawasan Admin');
  });

  it('renders the original allocated agreement next to its original schedule after an amendment', () => {
    const snapshot = {
      version: 1,
      capturedAt: ORDER.createdAt,
      availability: {
        id: 'slot',
        assetId: 'asset',
        quantity: 2,
        startAt: ORDER.bookingStartAt!,
        endAt: ORDER.bookingEndAt!,
        currency: 'IDR',
      },
      offer: {
        version: 1,
        listingName: 'Armada setara',
        quantity: 4,
        attributes: [],
        priceBasis: 'PER_UNIT' as const,
        unitOfferAmount: 25000,
        offeredTotalAmount: 100000,
      },
    };
    const originalBid = {
      id: 'bid',
      bidderId: 'seller',
      amount: 100000,
      currency: 'IDR',
      status: 'WINNING' as const,
      submittedAt: ORDER.createdAt,
    };
    fixture.componentInstance.order.set({
      ...ORDER,
      amount: 120000,
      specificationSnapshot: snapshot,
      winningBid: originalBid,
    });
    fixture.detectChanges();
    let price = fixture.nativeElement.querySelector(
      'app-order-specification-snapshot .snapshot-price',
    );
    expect(price.textContent).toContain('Rp100.000');
    expect(price.textContent).not.toContain('Rp120.000');
    fixture.componentInstance.order.update((current) => ({ ...current!, orderGroupId: 'group' }));
    fixture.detectChanges();
    price = fixture.nativeElement.querySelector('app-order-specification-snapshot .snapshot-price');
    expect(price.textContent).toContain('Rp50.000');
    expect(price.textContent).toContain('2 unit');
    expect(price.textContent).not.toContain('Rp100.000');
  });

  it('does not mount or poll tracking for fixed assets, but retains it for an eligible moving asset', () => {
    jest.useFakeTimers();
    const tracking = jest.spyOn(TestBed.inject(TrackingApiService), 'forOrder');
    tracking.mockClear();
    const asset = {
      id: 'asset',
      ownerId: SELLER.id,
      name: 'Ruang tetap',
      assetType: 'VEHICLE' as const,
      status: 'ACTIVE' as const,
      baseLocation: 'Jakarta',
      locationMode: 'FIXED' as const,
      trackingEnabled: false,
    };
    fixture.componentInstance.order.set({ ...ORDER, asset });
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('app-order-tracking')).toBeNull();
    expect(tracking).not.toHaveBeenCalled();
    fixture.componentInstance.order.set({
      ...ORDER,
      asset: { ...asset, locationMode: 'MOVING', trackingEnabled: true },
    });
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('app-order-tracking')).not.toBeNull();
    jest.advanceTimersByTime(0);
    expect(tracking).toHaveBeenCalledWith('AUCTION_ORDER', ORDER.id);
    jest.useRealTimers();
  });

  it('shows MARK_AS_PAID notice for buyer and displays totalDue including deposit once paid', () => {
    sessionUser.set({ ...ADMIN, id: ORDER.buyerId, roles: ['BUYER'] });
    financeApi.getBookingPolicy.mockReturnValue(
      of({ paymentSimulationMode: 'MARK_AS_PAID' } as BookingPolicy),
    );
    operationsApi.getOrder.mockReturnValue(
      of({ ...ORDER, depositAmount: 150000, paymentExpiresAt: '2099-08-05T10:00:00.000Z' }),
    );
    fixture.componentInstance.ngOnInit();
    fixture.detectChanges();

    expect(fixture.componentInstance.isMarkAsPaidMode()).toBe(true);
    expect(financeApi.getWallet).not.toHaveBeenCalled();
    expect(fixture.nativeElement.textContent).toContain('Menunggu konfirmasi pembayaran');
    expect(fixture.nativeElement.textContent).not.toContain('MARK_AS_PAID');
    expect(fixture.nativeElement.querySelector('.pay-button')).toBeNull();

    fixture.componentInstance.pay();
    expect(financeApi.pay).not.toHaveBeenCalled();

    fixture.componentInstance.order.set({
      ...ORDER,
      status: 'CONFIRMED',
      amount: 850000,
      depositAmount: 150000,
    });
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.payment-complete')?.textContent).toContain(
      'Rp1.000.000',
    );
  });
});
