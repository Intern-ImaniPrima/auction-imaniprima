import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { Subject, of, throwError } from 'rxjs';
import { FinanceApiService } from '../../core/finance-api.service';
import { MarketApiService } from '../../core/market-api.service';
import { BookingPolicy, Order, OrderGroup, Wallet } from '../../core/models';
import { SessionService } from '../../core/session.service';
import { OrderGroupPage } from './order-group-page';

const share = (id: string, vendor: string, amount: number, quantity: number) =>
  ({
    id,
    orderType: 'REVERSE_AUCTION',
    auctionId: 'auction',
    orderGroupId: 'group',
    winningBidId: `bid-${id}`,
    buyerId: 'buyer',
    vendorId: vendor,
    amount,
    quantity,
    currency: 'IDR',
    status: 'PENDING_PAYMENT',
    vendor: { id: vendor, name: `Seller ${vendor}`, email: '', verificationStatus: 'VERIFIED' },
    receiptNumber: null,
  }) as unknown as Order & { receiptNumber: string | null };

const group: OrderGroup = {
  id: 'group',
  auctionId: 'auction',
  serviceRequestId: 'request',
  buyerId: 'buyer',
  status: 'PENDING_PAYMENT',
  totalAmount: 5500000,
  currency: 'IDR',
  bookingStartAt: '2099-10-20T02:00:00Z',
  bookingEndAt: '2099-10-20T10:00:00Z',
  paymentExpiresAt: '2099-10-19T02:00:00Z',
  createdAt: '2099-10-18T02:00:00Z',
  title: 'Turnamen enam lapangan',
  orders: [share('a', 'seller-a', 4000000, 4), share('b', 'seller-b', 1500000, 2)],
};
const wallet = (balance: number) => ({ balance, currency: 'IDR' }) as Wallet;

async function render(
  balance = 6000000,
  role: 'BUYER' | 'ADMIN' = 'BUYER',
  paymentMode: 'WALLET' | 'MARK_AS_PAID' = 'WALLET',
) {
  const market = {
    getBookingPolicy: jest
      .fn<MarketApiService['getBookingPolicy']>()
      .mockReturnValue(of({ paymentSimulationMode: paymentMode } as BookingPolicy)),
    getOrderGroup: jest.fn<MarketApiService['getOrderGroup']>().mockReturnValue(of(group)),
    cancelOrderGroup: jest.fn<MarketApiService['cancelOrderGroup']>(),
  };
  const finance = {
    getWallet: jest.fn<FinanceApiService['getWallet']>().mockReturnValue(of(wallet(balance))),
    payOrderGroup: jest.fn<FinanceApiService['payOrderGroup']>(),
    markOrderGroupPaid: jest.fn<FinanceApiService['markOrderGroupPaid']>(),
  };
  await TestBed.configureTestingModule({
    imports: [OrderGroupPage],
    providers: [
      provideRouter([]),
      { provide: ActivatedRoute, useValue: { snapshot: { paramMap: { get: () => 'group' } } } },
      { provide: MarketApiService, useValue: market },
      { provide: FinanceApiService, useValue: finance },
      {
        provide: SessionService,
        useValue: {
          user: signal({ id: role === 'BUYER' ? 'buyer' : 'admin', roles: [role] }),
        },
      },
    ],
  }).compileComponents();
  const fixture = TestBed.createComponent(OrderGroupPage);
  fixture.detectChanges();
  return { fixture, component: fixture.componentInstance, market, finance };
}
const button = (fixture: { nativeElement: HTMLElement }, text: string) =>
  [...fixture.nativeElement.querySelectorAll('button')].find((item) =>
    item.textContent?.includes(text),
  ) as HTMLButtonElement | undefined;

describe('OrderGroupPage', () => {
  it('waits for Admin in mark-as-paid mode and never offers wallet checkout', async () => {
    const { fixture, component, finance } = await render(6000000, 'BUYER', 'MARK_AS_PAID');
    component.pay();
    expect(finance.payOrderGroup).not.toHaveBeenCalled();
    expect(button(fixture, 'Bayar seluruh alokasi')).toBeUndefined();
    expect(fixture.nativeElement.textContent).toContain('Menunggu konfirmasi pembayaran simulasi.');
    expect(fixture.nativeElement.textContent).not.toContain('Admin');
  });
  it('only lets Admin mark a group paid when that mode is enabled', async () => {
    const { component, finance } = await render(6000000, 'ADMIN', 'WALLET');
    component.markPaid();
    expect(finance.markOrderGroupPaid).not.toHaveBeenCalled();
  });
  afterEach(() => {
    TestBed.resetTestingModule();
  });

  it('shows every Seller share and the single total to pay', async () => {
    const { fixture } = await render();
    const text = fixture.nativeElement.textContent;
    expect(text).toContain('Seller seller-a');
    expect(text).toContain('Seller seller-b');
    expect(text).toContain('6 unit');
    expect(button(fixture, 'Bayar seluruh alokasi')).toBeDefined();
    expect(fixture.nativeElement.querySelector('.shares-heading h2')?.textContent).toContain(
      'Rincian setiap Seller',
    );
    expect(fixture.nativeElement.querySelector('.checkout-total strong')?.textContent).toContain(
      '5.500.000',
    );
    expect(fixture.nativeElement.querySelectorAll('.share-heading')).toHaveLength(2);
  });

  it('keeps the total visible after payment without offering a second checkout', async () => {
    const { fixture, component, market } = await render();
    market.getOrderGroup.mockReturnValue(
      of({
        ...group,
        status: 'CONFIRMED',
        orders: group.orders.map((order) => ({ ...order, status: 'CONFIRMED' as const })),
      }),
    );
    component.load();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.checkout-total strong')?.textContent).toContain(
      '5.500.000',
    );
    expect(fixture.nativeElement.querySelectorAll('.share-link')).toHaveLength(2);
    expect(button(fixture, 'Bayar seluruh alokasi')).toBeUndefined();
    expect(fixture.nativeElement.textContent).toContain('Pembayaran tercatat');
  });

  it('does not describe a cancelled allocation as paid or allow checkout', async () => {
    const { fixture, component, market } = await render();
    market.getOrderGroup.mockReturnValue(of({ ...group, status: 'CANCELLED' }));
    component.load();
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Jadwal seluruh Seller sudah dilepas');
    expect(fixture.nativeElement.textContent).not.toContain('Pembayaran tercatat');
    expect(button(fixture, 'Bayar seluruh alokasi')).toBeUndefined();
  });

  it('keeps the same idempotency key when a timed-out payment is retried', async () => {
    const { fixture, component, finance } = await render();
    finance.payOrderGroup.mockReturnValueOnce(throwError(() => ({ status: 0 })));
    component.pay();
    finance.payOrderGroup.mockReturnValueOnce(of({ ...group, status: 'CONFIRMED' as const }));
    component.pay();
    const [first, second] = finance.payOrderGroup.mock.calls;
    expect(first[1]).toBe(second[1]);
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Pembayaran berhasil');
    expect(finance.getWallet).toHaveBeenCalledTimes(2);
  });

  it('charges and checks the rent plus every deposit, as the backend debits', async () => {
    const { fixture, component, market } = await render(5500000);
    market.getOrderGroup.mockReturnValue(
      of({
        ...group,
        orders: group.orders.map((order) => ({ ...order, depositAmount: 150000 })),
      }),
    );
    component.load();
    fixture.detectChanges();
    expect(component.depositTotal()).toBe(300000);
    expect(component.totalDue()).toBe(5800000);
    expect(component.shortfall()).toBe(300000);
    expect(button(fixture, 'Bayar seluruh alokasi')).toBeUndefined();
    expect(fixture.nativeElement.textContent).toContain('Rp5.800.000');
  });

  it('asks the Buyer to isi saldo instead of offering a payment that will fail', async () => {
    const { fixture } = await render(5000000);
    expect(button(fixture, 'Bayar seluruh alokasi')).toBeUndefined();
    expect(fixture.nativeElement.textContent).toContain('Saldo kurang');
  });

  it('cancels the whole allocation after an explicit confirmation', async () => {
    const { fixture, component, market } = await render();
    market.cancelOrderGroup.mockReturnValue(of({ ...group, status: 'CANCELLED' as const }));
    button(fixture, 'Batalkan seluruh alokasi')!.click();
    fixture.detectChanges();
    expect(market.cancelOrderGroup).not.toHaveBeenCalled();
    button(fixture, 'Ya, batalkan alokasi')!.click();
    expect(market.cancelOrderGroup).toHaveBeenCalledWith('group', undefined);
    expect(component.group()?.status).toBe('CANCELLED');
  });

  it('requires an Admin reason before cancelling', async () => {
    const { component, market } = await render(0, 'ADMIN');
    component.cancelReason = 'singkat';
    component.cancel();
    expect(market.cancelOrderGroup).not.toHaveBeenCalled();
    expect(component.error()).toContain('minimal 10 karakter');
  });

  it('reloads when the route id param changes', async () => {
    const paramMap$ = new Subject<ReturnType<typeof convertToParamMap>>();
    const market = {
      getBookingPolicy: jest
        .fn<MarketApiService['getBookingPolicy']>()
        .mockReturnValue(of({ paymentSimulationMode: 'WALLET' } as BookingPolicy)),
      getOrderGroup: jest.fn<MarketApiService['getOrderGroup']>().mockReturnValue(of(group)),
      cancelOrderGroup: jest.fn<MarketApiService['cancelOrderGroup']>(),
    };
    const finance = {
      getWallet: jest.fn<FinanceApiService['getWallet']>().mockReturnValue(of(wallet(6000000))),
      payOrderGroup: jest.fn<FinanceApiService['payOrderGroup']>(),
      markOrderGroupPaid: jest.fn<FinanceApiService['markOrderGroupPaid']>(),
    };
    await TestBed.configureTestingModule({
      imports: [OrderGroupPage],
      providers: [
        provideRouter([]),
        {
          provide: ActivatedRoute,
          useValue: {
            paramMap: paramMap$.asObservable(),
            snapshot: { paramMap: convertToParamMap({ id: 'group-1' }) },
          },
        },
        { provide: MarketApiService, useValue: market },
        { provide: FinanceApiService, useValue: finance },
        { provide: SessionService, useValue: { user: signal({ id: 'buyer', roles: ['BUYER'] }) } },
      ],
    }).compileComponents();
    TestBed.createComponent(OrderGroupPage).detectChanges();

    paramMap$.next(convertToParamMap({ id: 'group-1' }));
    paramMap$.next(convertToParamMap({ id: 'group-2' }));
    expect(market.getOrderGroup).toHaveBeenCalledWith('group-1');
    expect(market.getOrderGroup).toHaveBeenCalledWith('group-2');
  });
});
