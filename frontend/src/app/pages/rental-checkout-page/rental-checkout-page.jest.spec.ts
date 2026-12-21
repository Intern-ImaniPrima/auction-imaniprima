import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { ActivatedRoute, Router, provideRouter } from '@angular/router';
import { of, throwError } from 'rxjs';

import { FinanceApiService } from '../../core/finance-api.service';
import { BookingPolicy, Payment, RentalOrder, User, Wallet } from '../../core/models';
import { RentalApiService } from '../../core/rental-api.service';
import { SessionService } from '../../core/session.service';
import { RentalCheckoutPage } from './rental-checkout-page';
import { TopUpForm } from '../../shared/top-up-form/top-up-form';

const BUYER: User = {
  id: 'buyer-1',
  name: 'Buyer Satu',
  email: 'buyer@example.test',
  verificationStatus: 'VERIFIED',
  status: 'ACTIVE',
  roles: ['BUYER'],
};

const PENDING_RENTAL: RentalOrder = {
  id: 'rental-1',
  buyerId: BUYER.id,
  vendorId: 'seller-1',
  assetId: 'asset-1',
  availabilityId: 'availability-1',
  bookingStartAt: '2099-07-26T03:00:00.000Z',
  bookingEndAt: '2099-07-26T05:00:00.000Z',
  unitPriceAmount: 325000,
  durationUnit: 'hour',
  billableUnits: 2,
  priceAmount: 650000,
  currency: 'IDR',
  status: 'PENDING_PAYMENT',
  paymentExpiresAt: '2099-07-21T10:00:00.000Z',
  createdAt: '2026-07-21T08:30:00.000Z',
  asset: {
    id: 'asset-1',
    ownerId: 'seller-1',
    name: 'Ruang Rapat Nusantara',
    assetType: 'OTHER',
    status: 'ACTIVE',
    baseLocation: 'Jakarta Selatan',
    metadata: {
      imageUrl: 'https://example.test/meeting-room.jpg',
    },
  },
  vendor: {
    id: 'seller-1',
    name: 'PT Ruang Nusantara',
    email: 'seller@example.test',
    verificationStatus: 'VERIFIED',
  },
  availability: {
    id: 'availability-1',
    assetId: 'asset-1',
    status: 'RESERVED',
    startAt: '2099-07-26T02:00:00.000Z',
    endAt: '2099-07-26T10:00:00.000Z',
    priceAmount: 650000,
    currency: 'IDR',
  },
};

const WALLET: Wallet = {
  id: 'wallet-1',
  userId: BUYER.id,
  balance: 1000000,
  currency: 'IDR',
  createdAt: '2026-07-21T08:00:00.000Z',
  updatedAt: '2026-07-21T08:00:00.000Z',
};

const PAYMENT: Payment = {
  id: 'payment-1',
  payerId: BUYER.id,
  walletId: WALLET.id,
  targetType: 'RENTAL_ORDER',
  rentalOrderId: PENDING_RENTAL.id,
  amount: PENDING_RENTAL.priceAmount,
  currency: 'IDR',
  status: 'SUCCEEDED',
  paidAt: '2026-07-21T09:00:00.000Z',
  createdAt: '2026-07-21T09:00:00.000Z',
  updatedAt: '2026-07-21T09:00:00.000Z',
};

async function render(
  rentals: RentalOrder[],
  wallet: Wallet = WALLET,
  toppedUpWallet: Wallet = WALLET,
  paymentSimulationMode: 'WALLET' | 'MARK_AS_PAID' = 'WALLET',
) {
  const rentalApi = {
    getRental: jest.fn<RentalApiService['getRental']>(),
    getBookingPolicy: jest
      .fn<RentalApiService['getBookingPolicy']>()
      .mockReturnValue(of({ paymentSimulationMode } as BookingPolicy)),
  };
  const financeApi = {
    getWallet: jest.fn<FinanceApiService['getWallet']>(),
    pay: jest.fn<FinanceApiService['pay']>(),
    topUp: jest.fn<FinanceApiService['topUp']>(),
  };
  [...rentals.map((rental) => of(rental))].forEach((response) =>
    rentalApi.getRental.mockReturnValueOnce(response),
  );
  financeApi.getWallet.mockReturnValue(of(wallet));
  financeApi.pay.mockReturnValue(of(PAYMENT));
  financeApi.topUp.mockReturnValue(of(toppedUpWallet));

  const session = {
    user: signal(BUYER),
    mode: signal<'api'>('api'),
  };

  await TestBed.configureTestingModule({
    imports: [RentalCheckoutPage],
    providers: [
      provideRouter([]),
      {
        provide: ActivatedRoute,
        useValue: { snapshot: { paramMap: { get: () => PENDING_RENTAL.id } } },
      },
      { provide: RentalApiService, useValue: rentalApi },
      { provide: FinanceApiService, useValue: financeApi },
      { provide: SessionService, useValue: session },
    ],
  }).compileComponents();

  const router = TestBed.inject(Router);
  const navigate = jest.spyOn(router, 'navigate').mockReset().mockResolvedValue(true);
  const fixture = TestBed.createComponent(RentalCheckoutPage);
  fixture.detectChanges();

  return { fixture, rentalApi, financeApi, navigate };
}

describe('RentalPembayaranPage', () => {
  it('never suggests an insufficient top-up or describes a shortfall as zero remainder', async () => {
    const { fixture, financeApi } = await render([{ ...PENDING_RENTAL, priceAmount: 750000 }], {
      ...WALLET,
      balance: 0,
    });
    const page = fixture.componentInstance;
    page.openTopUpModal();
    fixture.detectChanges();
    const form = fixture.debugElement.query(By.directive(TopUpForm)).componentInstance as TopUpForm;
    expect(form.amountDue()).toBe(750000);
    expect(form.presets()).toEqual([750000, 1000000]);
    form.choose(500000);
    fixture.detectChanges();
    expect(form.stillShort()).toBe(250000);
    expect(fixture.nativeElement.querySelector('.balance-preview').textContent).toContain(
      'Masih kurang',
    );
    page.topUp(500000);
    expect(financeApi.topUp).not.toHaveBeenCalled();
  });
  it('keeps cent shortfalls and remaining balance exact without rounding the amount shown', async () => {
    const { fixture } = await render(
      [{ ...PENDING_RENTAL, priceAmount: 0.3, unitPriceAmount: 0.1, billableUnits: 3 }],
      { ...WALLET, balance: 0.1 },
    );
    expect(fixture.componentInstance.shortfall()).toBe(0.2);
    expect(fixture.nativeElement.querySelector('.summary-total').textContent).toContain('Rp0,3');
    fixture.componentInstance.wallet.set({ ...WALLET, balance: 0.5 });
    expect(fixture.componentInstance.remainingBalance()).toBe(0.2);
  });
  afterEach(() => {
    TestBed.resetTestingModule();
  });

  it('charges the rent plus the simulated deposit and shows the deposit apart', async () => {
    const { fixture } = await render(
      [{ ...PENDING_RENTAL, priceAmount: 300000, depositAmount: 200000 }],
      { ...WALLET, balance: 400000 },
    );
    const page = fixture.componentInstance;
    // The wallet covers the rent but not the deposit, so payment must wait for a top-up.
    expect(page.amountDue()).toBe(500000);
    expect(page.shortfall()).toBe(100000);
    const text = (fixture.nativeElement.textContent as string).replace(/\s+/g, ' ');
    expect(text).toContain('Deposit, kembali penuh saat pesanan selesai');
    expect(fixture.nativeElement.querySelector('.summary-total').textContent).toContain(
      'Rp500.000',
    );
    page.wallet.set({ ...WALLET, balance: 600000 });
    expect(page.remainingBalance()).toBe(100000);
  });

  it('shows confirmation before opening tracking after a successful simulated payment', async () => {
    const confirmedRental: RentalOrder = {
      ...PENDING_RENTAL,
      status: 'CONFIRMED',
      confirmedAt: '2026-07-21T09:00:00.000Z',
    };
    const { fixture, financeApi, navigate } = await render([PENDING_RENTAL, confirmedRental]);
    const component = fixture.componentInstance;

    expect(fixture.nativeElement.textContent).toContain('Selesaikan pembayaran');
    component.pay();
    fixture.detectChanges();

    expect(financeApi.pay).toHaveBeenCalledTimes(1);
    expect(financeApi.pay).toHaveBeenCalledWith('RENTAL_ORDER', PENDING_RENTAL.id);
    expect(component.rental()?.status).toBe('CONFIRMED');
    expect(component.paid()).toBe(true);
    expect(fixture.nativeElement.textContent).toContain(
      'Pesanan sewa berhasil, jadwal sudah dikunci.',
    );
    expect(navigate).not.toHaveBeenCalled();

    component.openOrder(PENDING_RENTAL.id);
    expect(navigate).toHaveBeenCalledWith(['/orders/rentals', PENDING_RENTAL.id], {
      replaceUrl: true,
      queryParams: { payment: 'success' },
    });
  });

  it('keeps Buyer usage address separate from the listing address after payment', async () => {
    const specificationSnapshot = {
      version: 1,
      capturedAt: '2026-11-20T02:00:00Z',
      usageAddress: {
        provinceCode: '31',
        regencyCode: '31.71',
        districtCode: '31.71.01',
        villageCode: '31.71.01.1001',
        street: 'Jalan penggunaan Buyer 12',
        province: 'DKI Jakarta',
        regency: 'Jakarta Pusat',
        district: 'Gambir',
        village: 'Gambir',
      },
    };
    const pending = { ...PENDING_RENTAL, specificationSnapshot };
    const { fixture } = await render([pending, { ...pending, status: 'CONFIRMED' }]);
    fixture.componentInstance.pay();
    fixture.detectChanges();
    const text = fixture.nativeElement.querySelector('.payment-success').textContent;
    expect(text).toContain('Lokasi produk');
    expect(text).toContain(PENDING_RENTAL.asset!.baseLocation);
    expect(text).toContain('Lokasi penggunaan');
    expect(text).toContain('Jalan penggunaan Buyer 12');
  });

  it('redirects an already confirmed rental without loading the wallet', async () => {
    const confirmedRental: RentalOrder = {
      ...PENDING_RENTAL,
      status: 'CONFIRMED',
      confirmedAt: '2026-07-21T09:00:00.000Z',
    };
    const { financeApi, navigate } = await render([confirmedRental]);

    expect(financeApi.getWallet).not.toHaveBeenCalled();
    expect(navigate).toHaveBeenCalledWith(['/orders/rentals', PENDING_RENTAL.id], {
      replaceUrl: true,
      queryParams: undefined,
    });
  });

  it('shows the immutable booking pricing snapshot', async () => {
    const { fixture } = await render([PENDING_RENTAL]);
    const text = fixture.nativeElement.textContent.replace(/\s+/g, ' ');
    const totalText = fixture.nativeElement
      .querySelector('.summary-total')
      ?.textContent.replace(/\s+/g, '');

    expect(text).toContain('Rincian pembayaran');
    expect(text).toContain('2 jam x Rp325.000');
    expect(totalText).toBe('TotalpembayaranRp650.000');
    expect(text).toMatch(/Sisa saldo setelah bayar\s*Rp350\.000/);
    expect(text).toContain('PT Ruang Nusantara');
    expect(text).toContain('Terverifikasi');
  });

  it('supports a wallet top-up before enabling payment', async () => {
    const lowBalanceWallet: Wallet = { ...WALLET, balance: 100000 };
    const toppedUpWallet: Wallet = { ...WALLET, balance: 700000 };
    const { fixture, financeApi } = await render(
      [PENDING_RENTAL],
      lowBalanceWallet,
      toppedUpWallet,
    );
    const component = fixture.componentInstance;

    expect(component.shortfall()).toBe(550000);
    expect(fixture.nativeElement.textContent).toContain('Saldo belum mencukupi');

    component.topUp(550000);
    fixture.detectChanges();

    expect(financeApi.topUp).toHaveBeenCalledTimes(1);
    expect(financeApi.topUp).toHaveBeenCalledWith(
      550000,
      'IDR',
      'Isi saldo untuk pembayaran sewa',
      expect.any(String),
    );
    expect(component.shortfall()).toBe(0);
    expect(component.remainingBalance()).toBe(50000);
    expect(fixture.nativeElement.textContent).toContain('Saldo mencukupi');
  });

  it('falls back when the produk image cannot be loaded', async () => {
    const { fixture } = await render([PENDING_RENTAL]);
    const component = fixture.componentInstance;

    expect(component.listingImageUrl()).toBe('https://example.test/meeting-room.jpg');
    component.markListingImageBroken('https://example.test/meeting-room.jpg');
    fixture.detectChanges();

    expect(component.listingImageUrl()).toBeNull();
    expect(fixture.nativeElement.querySelector('.listing-mark img')).toBeNull();
  });

  it('does not load the wallet for an expired checkout', async () => {
    const expiredRental: RentalOrder = {
      ...PENDING_RENTAL,
      paymentExpiresAt: '2020-01-01T00:00:00.000Z',
    };
    const { fixture, financeApi } = await render([expiredRental]);
    const text = fixture.nativeElement.textContent.replace(/\s+/g, ' ');

    expect(financeApi.getWallet).not.toHaveBeenCalled();
    expect(text).toContain('Batas pembayaran telah berakhir');
    expect(fixture.nativeElement.querySelector('.pay-button')).toBeNull();
  });

  it('shows a recoverable load state when checkout data is temporarily unavailable', async () => {
    const { fixture, rentalApi } = await render([PENDING_RENTAL]);
    const component = fixture.componentInstance;
    rentalApi.getRental.mockReturnValue(
      throwError(() => ({ error: { message: 'Pesanan sedang tidak dapat diakses.' } })),
    );

    component.retryLoad();
    fixture.detectChanges();

    expect(component.loadFailed()).toBe(true);
    expect(fixture.nativeElement.textContent).toContain('Pembayaran belum dapat dimuat');
    expect(fixture.nativeElement.textContent).not.toContain('Pembayaran tidak ditemukan');

    rentalApi.getRental.mockReturnValue(of(PENDING_RENTAL));
    fixture.nativeElement.querySelector('.load-failure button').click();
    fixture.detectChanges();

    expect(component.loadFailed()).toBe(false);
    expect(fixture.nativeElement.textContent).toContain('Selesaikan pembayaran');
  });

  it('hides wallet pay/top-up controls and guards pay() when paymentSimulationMode is MARK_AS_PAID', async () => {
    const { fixture, financeApi } = await render([PENDING_RENTAL], WALLET, WALLET, 'MARK_AS_PAID');
    const component = fixture.componentInstance;

    expect(component.isMarkAsPaidMode()).toBe(true);
    expect(financeApi.getWallet).not.toHaveBeenCalled();
    expect(fixture.nativeElement.textContent).toContain('Menunggu konfirmasi pembayaran');
    expect(fixture.nativeElement.querySelector('.wallet-payment')).toBeNull();
    expect(fixture.nativeElement.querySelector('.pay-button')).toBeNull();

    component.pay();
    component.topUp(100000);
    expect(financeApi.pay).not.toHaveBeenCalled();
    expect(financeApi.topUp).not.toHaveBeenCalled();
  });
});
