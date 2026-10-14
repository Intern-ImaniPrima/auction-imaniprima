import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { TestBed } from '@angular/core/testing';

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
});
