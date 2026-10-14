import { afterEach, describe, expect, it, jest } from '@jest/globals';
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
    };
    financeApi.getWallet.mockReturnValue(throwError(() => new Error('API unavailable')));
    financeApi.listMyOrders.mockReturnValue(of(emptyPage<Order>()));
    financeApi.listMyRentals.mockReturnValue(of(emptyPage<RentalOrder>()));
    financeApi.listMyPayments.mockReturnValue(of(emptyPage<Payment>()));
    financeApi.listWalletTransactions.mockReturnValue(of(emptyPage<WalletTransaction>()));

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
  });
});
