import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { TestBed } from '@angular/core/testing';
import { firstValueFrom, of, Subject } from 'rxjs';
import { Payment, Wallet } from './models';

import { ApiClientService } from './api-client.service';
import { FinanceApiService } from './finance-api.service';

describe('FinanceApiService', () => {
  let service: FinanceApiService;
  let api: { [K in 'get' | 'post']: jest.Mock<ApiClientService[K]> };

  beforeEach(() => {
    api = { get: jest.fn<ApiClientService['get']>(), post: jest.fn<ApiClientService['post']>() };
    TestBed.configureTestingModule({
      providers: [FinanceApiService, { provide: ApiClientService, useValue: api }],
    });
    service = TestBed.inject(FinanceApiService);
  });

  it('loads a receipt by payment target without exposing it through a public identifier', () => {
    service.getReceipt('RENTAL_ORDER', 'rental-order-1');

    expect(api.get).toHaveBeenCalledTimes(1);
    expect(api.get).toHaveBeenCalledWith('/payments/receipts/RENTAL_ORDER/rental-order-1');
  });

  it('publishes authoritative wallet reads and top-ups to the shared header state', async () => {
    const wallet: Wallet = {
      id: 'w1',
      userId: 'buyer1',
      balance: 0,
      currency: 'IDR',
      createdAt: '',
      updatedAt: '',
    };
    api.get.mockReturnValue(of(wallet));
    await firstValueFrom(service.getWallet());
    expect(service.currentWallet()?.balance).toBe(0);
    api.post.mockReturnValue(of({ ...wallet, balance: 5000000 }));
    await firstValueFrom(service.topUp(5000000));
    expect(service.currentWallet()?.balance).toBe(5000000);
  });

  it('invalidates shared balance after a successful payment instead of guessing its value', async () => {
    service.currentWallet.set({
      id: 'w1',
      userId: 'buyer1',
      balance: 1000000,
      currency: 'IDR',
      createdAt: '',
      updatedAt: '',
    });
    api.post.mockReturnValue(of({ id: 'p1', status: 'SUCCEEDED' } as Payment));
    await firstValueFrom(service.pay('AUCTION_ORDER', 'order1'));
    expect(service.currentWallet()).toBeNull();
    expect(service.walletRevision()).toBe(1);
  });

  it('does not restore a pre-payment GET response after payment invalidated it', async () => {
    const pending = new Subject<Wallet>();
    api.get.mockReturnValue(pending);
    const read = firstValueFrom(service.getWallet());
    api.post.mockReturnValue(of({ id: 'p1', status: 'SUCCEEDED' } as Payment));
    await firstValueFrom(service.pay('AUCTION_ORDER', 'order1'));
    pending.next({
      id: 'w1',
      userId: 'buyer1',
      balance: 1000000,
      currency: 'IDR',
      createdAt: '',
      updatedAt: '',
    });
    await read;
    expect(service.currentWallet()).toBeNull();
  });
});
