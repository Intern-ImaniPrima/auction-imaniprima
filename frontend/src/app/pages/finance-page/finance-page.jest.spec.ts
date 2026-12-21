import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router, convertToParamMap, provideRouter } from '@angular/router';
import { Subject, of, throwError } from 'rxjs';

import { FinanceApiService } from '../../core/finance-api.service';
import {
  BookingPolicy,
  Order,
  PageResult,
  Payment,
  RentalOrder,
  User,
  Wallet,
  WalletTransaction,
} from '../../core/models';
import { SessionService } from '../../core/session.service';
import { FinancePage } from './finance-page';

const BUYER: User = {
  id: 'buyer-finance',
  name: 'Buyer Finance',
  email: 'buyer.finance@example.test',
  verificationStatus: 'VERIFIED',
  status: 'ACTIVE',
  roles: ['BUYER'],
};

const WALLET: Wallet = {
  id: 'wallet-finance',
  userId: BUYER.id,
  balance: 750000,
  currency: 'IDR',
  createdAt: '2026-09-01T00:00:00.000Z',
  updatedAt: '2026-09-01T00:00:00.000Z',
};

function emptyPage<T>(): PageResult<T> {
  return { items: [], meta: { page: 1, limit: 100, total: 0, totalPages: 0 } };
}

describe('FinancePage', () => {
  afterEach(() => {
    TestBed.resetTestingModule();
  });

  it('does not present a zero balance as real data when loading fails and can retry', async () => {
    const financeApi = {
      getWallet: jest.fn<FinanceApiService['getWallet']>(),
      listMyOrders: jest.fn<FinanceApiService['listMyOrders']>(),
      listMyRentals: jest.fn<FinanceApiService['listMyRentals']>(),
      listMyPayments: jest.fn<FinanceApiService['listMyPayments']>(),
      listWalletTransactions: jest.fn<FinanceApiService['listWalletTransactions']>(),
      topUp: jest.fn<FinanceApiService['topUp']>(),
      pay: jest.fn<FinanceApiService['pay']>(),
      getBookingPolicy: jest
        .fn<FinanceApiService['getBookingPolicy']>()
        .mockReturnValue(of({ paymentSimulationMode: 'WALLET' } as BookingPolicy)),
    };
    financeApi.getWallet.mockReturnValue(throwError(() => new Error('API unavailable')));
    financeApi.listMyOrders.mockReturnValue(of(emptyPage<Order>()));
    financeApi.listMyRentals.mockReturnValue(of(emptyPage<RentalOrder>()));
    financeApi.listMyPayments.mockReturnValue(of(emptyPage<Payment>()));
    financeApi.listWalletTransactions.mockReturnValue(of(emptyPage<WalletTransaction>()));

    await TestBed.configureTestingModule({
      imports: [FinancePage],
      providers: [
        provideRouter([]),
        {
          provide: ActivatedRoute,
          useValue: { queryParamMap: of(convertToParamMap({})) },
        },
        { provide: FinanceApiService, useValue: financeApi },
        {
          provide: SessionService,
          useValue: { mode: signal<'api'>('api'), user: signal(BUYER) },
        },
      ],
    }).compileComponents();

    const fixture = TestBed.createComponent(FinancePage);
    fixture.detectChanges();
    const component = fixture.componentInstance;
    expect(component.transactionDescriptionLabel('Simulated wallet top up')).toBe(
      'Isi saldo wallet',
    );
    expect(component.transactionDescriptionLabel('Simulated wallet isi saldo')).toBe(
      'Isi saldo wallet',
    );
    expect(component.transactionDescriptionLabel('Seeded initial top up for Buyer QA')).toBe(
      'Saldo awal untuk Buyer QA',
    );
    expect(component.transactionDescriptionLabel('Seeded initial isi saldo for Buyer QA')).toBe(
      'Saldo awal untuk Buyer QA',
    );
    expect(component.transactionDescriptionLabel('Catatan pengguna tetap utuh')).toBe(
      'Catatan pengguna tetap utuh',
    );

    expect(component.loadFailed()).toBe(true);
    expect(fixture.nativeElement.textContent).toContain('Data wallet belum dapat dimuat');
    expect(fixture.nativeElement.querySelector('.finance-page').classList).toContain('load-failed');
    // CSS visibility is verified in unit-browser-boundaries.spec.ts using real Chrome.

    financeApi.getWallet.mockReturnValue(of(WALLET));
    fixture.nativeElement.querySelector('.finance-recovery button').click();
    fixture.detectChanges();

    expect(component.loadFailed()).toBe(false);
    expect(component.wallet()?.balance).toBe(WALLET.balance);
    expect(fixture.nativeElement.querySelector('.balance-card')).not.toBeNull();

    financeApi.listMyPayments.mockImplementation((page = 1, status) =>
      of({
        items: [],
        meta: {
          page,
          limit: 10,
          total: status ? 25 : 35,
          totalPages: status ? 3 : 4,
        },
      }),
    );
    component.load();
    expect(component.confirmedPayments()).toBe(25);
    component.changeHistoryPage(1);
    expect(component.paymentPage()).toBe(2);
    expect(financeApi.listMyPayments).toHaveBeenLastCalledWith(2);
    expect(component.confirmedPayments()).toBe(25);

    financeApi.topUp.mockReturnValue(
      throwError(() => ({ error: { message: 'Ruang pengembalian harus disisakan.' } })),
    );
    component.topUp({ amount: 100000, description: 'Retry fixture' });
    const intent = financeApi.topUp.mock.calls.at(-1)![3];
    component.topUp({ amount: 100000, description: 'Retry fixture' });
    expect(financeApi.topUp.mock.calls.at(-1)![3]).toBe(intent);
    expect(component.error()).toContain('Ruang pengembalian');

    const rental = {
      id: 'rental-with-deposit',
      buyerId: BUYER.id,
      priceAmount: 750000,
      depositAmount: 250000,
      currency: 'IDR',
      status: 'PENDING_PAYMENT',
      bookingStartAt: '2099-11-20T02:00:00.000Z',
      bookingEndAt: '2099-11-20T05:00:00.000Z',
    } as RentalOrder;
    const order = {
      id: 'order-with-deposit',
      buyerId: BUYER.id,
      amount: 500000,
      depositAmount: 100000,
      currency: 'IDR',
      status: 'PENDING_PAYMENT',
      bookingStartAt: '2099-11-20T02:00:00.000Z',
      bookingEndAt: '2099-11-20T05:00:00.000Z',
      availability: { startAt: '2099-10-01T00:00:00.000Z', endAt: '2099-12-31T00:00:00.000Z' },
    } as Order;
    component.rentals.set([rental]);
    component.orders.set([order]);
    expect(component.totalPendingAmount()).toBe(1600000);
    component.openRentalReview(rental);
    expect(component.selectedPayable()?.amount).toBe(1000000);
    expect(component.selectedPayable()?.scheduleLabel).toContain('09.00 - 12.00');
    expect(component.selectedShortfall()).toBe(250000);
    expect(component.canPaySelected()).toBe(false);
    component.openAuctionReview(order);
    expect(component.selectedPayable()?.amount).toBe(600000);
    expect(component.selectedPayable()?.scheduleLabel).toContain('09.00 - 12.00');
    const payment = new Subject<Payment>();
    financeApi.pay.mockReturnValue(payment);
    component.paySelected();
    fixture.detectChanges();
    component.closeReview();
    expect(component.selectedPayable()?.targetId).toBe(order.id);
    expect(fixture.nativeElement.querySelector('.payment-drawer .cancel-button').disabled).toBe(
      true,
    );
    payment.error({ error: { message: 'QA rejected payment' } });
    fixture.detectChanges();
    expect(
      fixture.nativeElement.querySelector('.payment-drawer [role=alert]').textContent,
    ).toContain('QA rejected payment');
    expect(component.selectedPayable()?.targetId).toBe(order.id);
    expect(component.actionBusy()).toBe(false);
    const navigate = jest.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    component.closeReview();
    component.openAuctionReview({ ...order, orderGroupId: 'group-test' });
    expect(navigate).toHaveBeenCalledWith(['/orders/groups', 'group-test']);
    expect(component.selectedPayable()).toBeNull();
    expect(financeApi.pay).toHaveBeenCalledTimes(1);

    financeApi.getBookingPolicy.mockReturnValue(
      of({ paymentSimulationMode: 'MARK_AS_PAID' } as BookingPolicy),
    );
    component.load();
    fixture.detectChanges();
    expect(component.isMarkAsPaidMode()).toBe(true);
    expect(fixture.nativeElement.textContent).toContain('konfirmasi pembayaran manual');
    expect(fixture.nativeElement.textContent).not.toContain('MARK_AS_PAID');
    component.topUp({ amount: 50000, description: 'Blocked' });
    component.payRentalOrder(rental);
    expect(financeApi.pay).toHaveBeenCalledTimes(1);
  });
});
