import { TestBed } from '@angular/core/testing';

import { ApiClientService } from './api-client.service';
import { FinanceApiService } from './finance-api.service';

describe('FinanceApiService', () => {
  let service: FinanceApiService;
  let api: jasmine.SpyObj<ApiClientService>;

  beforeEach(() => {
    api = jasmine.createSpyObj<ApiClientService>('ApiClientService', ['get', 'post']);
    TestBed.configureTestingModule({
      providers: [FinanceApiService, { provide: ApiClientService, useValue: api }],
    });
    service = TestBed.inject(FinanceApiService);
  });

  it('loads a receipt by payment target without exposing it through a public identifier', () => {
    service.getReceipt('RENTAL_ORDER', 'rental-order-1');

    expect(api.get).toHaveBeenCalledOnceWith('/payments/receipts/RENTAL_ORDER/rental-order-1');
  });
});
