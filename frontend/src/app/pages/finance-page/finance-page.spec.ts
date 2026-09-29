import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap } from '@angular/router';
import { of, throwError } from 'rxjs';

import { FinanceApiService } from '../../core/finance-api.service';
import {
  Order,
  PageResult,
  Payment,
  RentalOrder,
  User,
  Wallet,
  WalletTransaction,
} from '../../core/models';
import { SessionService } from '../../core/session.service';
import { WorkspaceStoreService } from '../../core/workspace-store.service';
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
  afterEach(() => TestBed.resetTestingModule());

  it('does not present a zero balance as real data when loading fails and can retry', async () => {
    const financeApi = jasmine.createSpyObj<FinanceApiService>('FinanceApiService', [
      'getWallet',
      'listMyOrders',
      'listMyRentals',
      'listMyPayments',
      'listWalletTransactions',
      'topUp',
      'pay',
    ]);
    financeApi.getWallet.and.returnValue(throwError(() => new Error('API unavailable')));
    financeApi.listMyOrders.and.returnValue(of(emptyPage<Order>()));
    financeApi.listMyRentals.and.returnValue(of(emptyPage<RentalOrder>()));
    financeApi.listMyPayments.and.returnValue(of(emptyPage<Payment>()));
    financeApi.listWalletTransactions.and.returnValue(of(emptyPage<WalletTransaction>()));

    await TestBed.configureTestingModule({
      imports: [FinancePage],
      providers: [
        {
          provide: ActivatedRoute,
          useValue: { queryParamMap: of(convertToParamMap({})) },
        },
        { provide: FinanceApiService, useValue: financeApi },
        {
          provide: SessionService,
          useValue: { mode: signal<'api'>('api'), user: signal(BUYER) },
        },
        { provide: WorkspaceStoreService, useValue: {} },
      ],
    }).compileComponents();

    const fixture = TestBed.createComponent(FinancePage);
    fixture.detectChanges();
    const component = fixture.componentInstance;

    expect(component.loadFailed()).toBeTrue();
    expect(fixture.nativeElement.textContent).toContain('Data wallet belum dapat dimuat');
    expect(fixture.nativeElement.querySelector('.finance-page').classList).toContain('load-failed');
    expect(getComputedStyle(fixture.nativeElement.querySelector('.wallet-overview')).display).toBe(
      'none',
    );

    financeApi.getWallet.and.returnValue(of(WALLET));
    fixture.nativeElement.querySelector('.finance-recovery button').click();
    fixture.detectChanges();

    expect(component.loadFailed()).toBeFalse();
    expect(component.wallet()?.balance).toBe(WALLET.balance);
    expect(fixture.nativeElement.querySelector('.balance-card')).not.toBeNull();
  });
});
