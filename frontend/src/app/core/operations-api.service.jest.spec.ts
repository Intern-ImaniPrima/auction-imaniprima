import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { TestBed } from '@angular/core/testing';

import { of, throwError } from 'rxjs';
import { ApiClientService } from './api-client.service';
import { FinanceApiService } from './finance-api.service';
import { OperationsApiService } from './operations-api.service';

describe('OperationsApiService', () => {
  let service: OperationsApiService;
  let api: {
    [K in 'delete' | 'get' | 'getBlob' | 'patch' | 'post']: jest.Mock<ApiClientService[K]>;
  };

  beforeEach(() => {
    api = {
      delete: jest.fn<ApiClientService['delete']>(),
      get: jest.fn<ApiClientService['get']>(),
      getBlob: jest.fn<ApiClientService['getBlob']>(),
      patch: jest.fn<ApiClientService['patch']>(),
      post: jest.fn<ApiClientService['post']>(),
    };
    TestBed.configureTestingModule({
      providers: [OperationsApiService, { provide: ApiClientService, useValue: api }],
    });
    service = TestBed.inject(OperationsApiService);
  });

  it('refreshes the Buyer balance after accepting a Reverse change, not after reject or failure', () => {
    const finance = TestBed.inject(FinanceApiService);
    api.patch.mockReturnValue(of({}));
    service.answerOrderChange('order-1', 'change-1', 'reject').subscribe();
    expect(finance.walletRevision()).toBe(0);
    service.answerOrderChange('order-1', 'change-1', 'accept').subscribe();
    expect(api.patch).toHaveBeenLastCalledWith(
      '/orders/order-1/change-requests/change-1/accept',
      {},
    );
    expect(finance.walletRevision()).toBe(1);
    api.patch.mockReturnValue(throwError(() => new Error('409')));
    service
      .answerOrderChange('order-1', 'change-1', 'accept')
      .subscribe({ error: () => undefined });
    expect(finance.walletRevision()).toBe(1);
  });

  it('loads an auction order detail by id', () => {
    service.getOrder('order-1');

    expect(api.get).toHaveBeenCalledTimes(1);
    expect(api.get).toHaveBeenCalledWith('/orders/order-1');
  });

  it('sends readiness to the assigned Seller action with an optional note', () => {
    service.acknowledgeOrder('order-1', 'Operator siap.');
    expect(api.patch).toHaveBeenCalledWith('/orders/order-1/acknowledge', {
      note: 'Operator siap.',
    });
    service.acknowledgeOrder('order-2');
    expect(api.patch).toHaveBeenCalledWith('/orders/order-2/acknowledge', { note: '' });
  });

  it('serializes combined order workspace filters and pagination', () => {
    service.listMyOrderWorkspace({
      query: 'dokumen regional',
      statusGroup: 'IN_PROGRESS',
      kind: 'AUCTION',
      sort: 'SERVICE_ASC',
      page: 2,
      limit: 6,
    });

    const requestedUrl = api.get.mock.calls.at(-1)![0];
    const url = new URL(requestedUrl, 'http://localhost');
    expect(url.pathname).toBe('/orders/me/workspace');
    expect(Object.fromEntries(url.searchParams.entries())).toEqual({
      statusGroup: 'IN_PROGRESS',
      kind: 'AUCTION',
      sort: 'SERVICE_ASC',
      page: '2',
      limit: '6',
      q: 'dokumen regional',
    });
  });

  it('keeps cancellation on the order action endpoint', () => {
    service.cancelOrder('order-1');

    expect(api.patch).toHaveBeenCalledTimes(1);
    expect(api.patch).toHaveBeenCalledWith('/orders/order-1/cancel');
  });

  it('includes the cancellation reason when supplied', () => {
    service.cancelOrder('order-1', 'Data transaksi perlu dikoreksi oleh admin.');

    expect(api.patch).toHaveBeenCalledTimes(1);
    expect(api.patch).toHaveBeenCalledWith('/orders/order-1/cancel', {
      reason: 'Data transaksi perlu dikoreksi oleh admin.',
    });
  });

  it('includes a cancellation reason for rental orders when supplied', () => {
    service.cancelRental('rental-1', 'Jadwal penyedia perlu diverifikasi ulang.');

    expect(api.patch).toHaveBeenCalledTimes(1);
    expect(api.patch).toHaveBeenCalledWith('/rentals/rental-1/cancel', {
      reason: 'Jadwal penyedia perlu diverifikasi ulang.',
    });
  });

  it('includes the fulfillment note when completing an auction order', () => {
    service.completeOrder('order-1', 'Layanan pengiriman selesai sesuai jadwal.');

    expect(api.patch).toHaveBeenCalledTimes(1);
    expect(api.patch).toHaveBeenCalledWith('/orders/order-1/complete', {
      completionNote: 'Layanan pengiriman selesai sesuai jadwal.',
    });
  });

  it('includes the fulfillment note when completing a rental order', () => {
    service.completeRental('rental-1', 'Ruangan telah dikembalikan dengan baik.');

    expect(api.patch).toHaveBeenCalledTimes(1);
    expect(api.patch).toHaveBeenCalledWith('/rentals/rental-1/complete', {
      completionNote: 'Ruangan telah dikembalikan dengan baik.',
    });
  });

  it('uses multipart form data when uploading auction fulfillment evidence', () => {
    const file = new File(['%PDF-1.7'], 'bukti.pdf', { type: 'application/pdf' });

    service.uploadOrderEvidence('order-1', file, '  Serah terima selesai.  ');

    const [path, body] = api.post.mock.calls.at(-1)! as [string, FormData];
    expect(path).toBe('/orders/order-1/evidence');
    expect(body.get('evidence')).toBe(file);
    expect(body.get('note')).toBe('Serah terima selesai.');
  });

  it('uses the private download endpoint for rental fulfillment evidence', () => {
    service.downloadRentalEvidence('rental-1', 'evidence-1');

    expect(api.getBlob).toHaveBeenCalledTimes(1);
    expect(api.getBlob).toHaveBeenCalledWith('/rentals/rental-1/evidence/evidence-1/download');
  });

  it('removes auction evidence through its transaction endpoint', () => {
    service.removeOrderEvidence('order-1', 'evidence-1');

    expect(api.delete).toHaveBeenCalledTimes(1);
    expect(api.delete).toHaveBeenCalledWith('/orders/order-1/evidence/evidence-1');
  });
});
