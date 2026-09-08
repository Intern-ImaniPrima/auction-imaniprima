import { TestBed } from '@angular/core/testing';
import { of } from 'rxjs';

import { AdminApiService } from './admin-api.service';
import { ApiClientService } from './api-client.service';

describe('AdminApiService', () => {
  let service: AdminApiService;
  let api: jasmine.SpyObj<ApiClientService>;

  beforeEach(() => {
    api = jasmine.createSpyObj<ApiClientService>('ApiClientService', [
      'get',
      'getBlob',
      'patch',
      'post',
    ]);
    api.get.and.returnValue(
      of({ items: [], meta: { page: 1, limit: 50, total: 0, totalPages: 0 } }),
    );
    api.getBlob.and.returnValue(of(new Blob()));
    api.patch.and.returnValue(of({}));
    api.post.and.returnValue(of({}));

    TestBed.configureTestingModule({
      providers: [AdminApiService, { provide: ApiClientService, useValue: api }],
    });
    service = TestBed.inject(AdminApiService);
  });

  it('builds the verification queue query from status and pagination options', () => {
    service.listVerifications({ status: 'PENDING', page: 2, limit: 25 });

    expect(api.get).toHaveBeenCalledOnceWith('/verifications?limit=25&status=PENDING&page=2');
  });

  it('builds the listing review query from status and pagination options', () => {
    service.listAssets({ status: 'PENDING_APPROVAL', page: 3, limit: 20 });

    expect(api.get).toHaveBeenCalledOnceWith('/assets?limit=20&status=PENDING_APPROVAL&page=3');
  });

  it('downloads a verification document through the authenticated API client', () => {
    service.downloadVerificationDocument('verification-1');

    expect(api.getBlob).toHaveBeenCalledOnceWith('/verifications/verification-1/document');
  });

  it('submits an explicit review decision and note', () => {
    service.reviewVerification('verification-1', 'REJECT', 'Dokumen tidak terbaca.');

    expect(api.patch).toHaveBeenCalledOnceWith('/verifications/verification-1/review', {
      decision: 'REJECT',
      reviewNote: 'Dokumen tidak terbaca.',
    });
  });

  it('submits a listing review decision and seller-facing note', () => {
    service.reviewAsset('asset-1', 'REJECT', 'Foto listing belum memperlihatkan layanan.');

    expect(api.patch).toHaveBeenCalledOnceWith('/assets/asset-1/review', {
      decision: 'REJECT',
      reviewNote: 'Foto listing belum memperlihatkan layanan.',
    });
  });

  it('sends audited reasons and fulfillment notes for admin order actions', () => {
    service.cancelOrder('order-1', 'Transaksi duplikat hasil verifikasi admin.');
    service.completeRental('rental-1', 'Pemenuhan telah diperiksa oleh admin.');

    expect(api.patch.calls.allArgs()).toEqual([
      [
        '/orders/order-1/cancel',
        { reason: 'Transaksi duplikat hasil verifikasi admin.' },
      ],
      [
        '/rentals/rental-1/complete',
        { completionNote: 'Pemenuhan telah diperiksa oleh admin.' },
      ],
    ]);
  });

  it('builds a filtered storage cleanup history query', () => {
    service.listStorageCleanupRuns({
      namespace: 'LISTINGS',
      mode: 'DELETE',
      trigger: 'ADMIN',
      status: 'PARTIAL',
      page: 2,
      limit: 10,
    });

    expect(api.get).toHaveBeenCalledOnceWith(
      '/admin/dashboard/operations/storage/cleanup-runs?namespace=LISTINGS&mode=DELETE&trigger=ADMIN&status=PARTIAL&page=2&limit=10',
    );
  });

  it('runs destructive storage cleanup with an idempotency key', () => {
    const request = {
      namespace: 'VERIFICATIONS' as const,
      minimumAgeHours: 48,
      batchSize: 25,
    };

    service.runStorageCleanup(request, 'cleanup-idempotency-key');

    expect(api.post).toHaveBeenCalledOnceWith(
      '/admin/dashboard/operations/storage/cleanup',
      request,
      { idempotencyKey: 'cleanup-idempotency-key' },
    );
  });
});
