import { TestBed } from '@angular/core/testing';

import { ApiClientService } from './api-client.service';
import { OperationsApiService } from './operations-api.service';

describe('OperationsApiService', () => {
  let service: OperationsApiService;
  let api: jasmine.SpyObj<ApiClientService>;

  beforeEach(() => {
    api = jasmine.createSpyObj<ApiClientService>('ApiClientService', ['get', 'patch']);
    TestBed.configureTestingModule({
      providers: [OperationsApiService, { provide: ApiClientService, useValue: api }],
    });
    service = TestBed.inject(OperationsApiService);
  });

  it('loads an auction order detail by id', () => {
    service.getOrder('order-1');

    expect(api.get).toHaveBeenCalledOnceWith('/orders/order-1');
  });

  it('keeps cancellation on the order action endpoint', () => {
    service.cancelOrder('order-1');

    expect(api.patch).toHaveBeenCalledOnceWith('/orders/order-1/cancel', {});
  });

  it('sends fulfillment notes when auction and rental orders are completed', () => {
    service.completeOrder('order-1', 'Layanan pengiriman selesai sesuai jadwal.');
    service.completeRental('rental-1', 'Ruangan telah dikembalikan dengan baik.');

    expect(api.patch.calls.allArgs()).toEqual([
      [
        '/orders/order-1/complete',
        { completionNote: 'Layanan pengiriman selesai sesuai jadwal.' },
      ],
      [
        '/rentals/rental-1/complete',
        { completionNote: 'Ruangan telah dikembalikan dengan baik.' },
      ],
    ]);
  });
});
