import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap } from '@angular/router';
import { of } from 'rxjs';

import { FinanceApiService } from '../../core/finance-api.service';
import { PaymentReceipt, User } from '../../core/models';
import { SessionService } from '../../core/session.service';
import { WorkspaceStoreService } from '../../core/workspace-store.service';
import { TransactionReceiptPage } from './transaction-receipt-page';

const orderId = '33333333-3333-4333-8333-333333333333';

const receipt: PaymentReceipt = {
  version: 1,
  receiptNumber: 'SIM-20260729-555555555555',
  issuedAt: '2026-07-29T08:15:30.000Z',
  issuer: {
    name: 'Imani Prima Marketplace',
    documentType: 'SIMULATED_PAYMENT_RECEIPT',
  },
  payment: {
    id: '55555555-5555-4555-8555-555555555555',
    status: 'SUCCEEDED',
    simulationMode: 'WALLET',
    amount: 150000,
    currency: 'IDR',
    paidAt: '2026-07-29T08:15:30.000Z',
    markedPaidNote: null,
  },
  transaction: {
    targetType: 'AUCTION_ORDER',
    targetId: orderId,
    orderType: 'REVERSE_AUCTION',
    title: 'Sewa ruang rapat untuk town hall',
    status: 'CONFIRMED',
    createdAt: '2026-07-28T07:00:00.000Z',
    notes: 'Gunakan akses loading dock timur',
    specificationSnapshot: null,
  },
  parties: {
    buyer: {
      id: '11111111-1111-4111-8111-111111111111',
      name: 'Buyer User',
      email: 'buyer@example.com',
    },
    seller: {
      id: '88888888-8888-4888-8888-888888888888',
      name: 'Seller User',
      email: 'seller@example.com',
    },
  },
  disclaimer:
    'Bukti ini berasal dari pembayaran simulasi dan tidak menunjukkan perpindahan uang nyata.',
};

describe('TransactionReceiptPage', () => {
  let fixture: ComponentFixture<TransactionReceiptPage>;
  let financeApi: { [K in 'getReceipt']: jest.Mock<FinanceApiService[K]> };

  beforeEach(async () => {
    financeApi = { getReceipt: jest.fn<FinanceApiService['getReceipt']>() };
    financeApi.getReceipt.mockReturnValue(of(receipt));

    const user: User = {
      id: receipt.parties.buyer.id,
      name: receipt.parties.buyer.name,
      email: receipt.parties.buyer.email,
      verificationStatus: 'VERIFIED',
      status: 'ACTIVE',
      roles: ['BUYER'],
    };
    const session = {
      mode: signal<'api' | 'demo'>('api'),
      user: signal(user),
      hasRole: (role: string) => user.roles.includes(role as User['roles'][number]),
    };
    const store = {
      payments: signal([]),
      orders: signal([]),
      rentals: signal([]),
    };

    await TestBed.configureTestingModule({
      imports: [TransactionReceiptPage],
      providers: [
        { provide: FinanceApiService, useValue: financeApi },
        { provide: SessionService, useValue: session },
        { provide: WorkspaceStoreService, useValue: store },
        {
          provide: ActivatedRoute,
          useValue: {
            snapshot: {
              data: {
                receiptTargetType: 'AUCTION_ORDER',
              },
              paramMap: convertToParamMap({
                id: orderId,
              }),
            },
          },
        },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(TransactionReceiptPage);
    fixture.detectChanges();
  });

  it('loads and renders the immutable receipt for its order target', () => {
    expect(financeApi.getReceipt).toHaveBeenCalledTimes(1);
    expect(financeApi.getReceipt).toHaveBeenCalledWith('AUCTION_ORDER', orderId);
    expect(fixture.componentInstance.receipt()).toEqual(receipt);

    const text = fixture.nativeElement.textContent;
    expect(text).toContain(receipt.receiptNumber);
    expect(text).toContain('Sewa ruang rapat untuk town hall');
    expect(text).toContain('Buyer User');
    expect(text).toContain('Seller User');
    expect(text).toContain('Transaksi');
    expect(text).toContain(receipt.disclaimer);
    expect(text).toContain('Rp 150,000');
    expect(text).toContain('Cetak / simpan PDF');
  });

  it('opens the browser print dialog from the print action', () => {
    const printSpy = jest.spyOn(window, 'print').mockReset();

    fixture.componentInstance.printReceipt();

    expect(printSpy).toHaveBeenCalledTimes(1);
  });
});
