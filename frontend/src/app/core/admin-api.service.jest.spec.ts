import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { TestBed } from '@angular/core/testing';
import { of } from 'rxjs';
import { AdminApiService } from './admin-api.service';
import { ApiClientService } from './api-client.service';
describe('AdminApiService', () => {
  let service: AdminApiService;
  let api: {
    get: ReturnType<typeof jest.fn>;
    getBlob: ReturnType<typeof jest.fn>;
    patch: ReturnType<typeof jest.fn>;
    post: ReturnType<typeof jest.fn>;
  };
  beforeEach(() => {
    api = { get: jest.fn(), getBlob: jest.fn(), patch: jest.fn(), post: jest.fn() };
    api.get.mockReturnValue(
      of({ items: [], meta: { page: 1, limit: 50, total: 0, totalPages: 0 } }),
    );
    api.getBlob.mockReturnValue(of(new Blob()));
    api.patch.mockReturnValue(of({}));
    api.post.mockReturnValue(of({}));
    TestBed.configureTestingModule({
      providers: [AdminApiService, { provide: ApiClientService, useValue: api }],
    });
    service = TestBed.inject(AdminApiService);
  });
  it('builds the verification queue query from status and pagination options', () => {
    service.listVerifications({ status: 'PENDING', page: 2, limit: 25 });
    expect(api.get).toHaveBeenCalledTimes(1);
    expect(api.get).toHaveBeenCalledWith('/verifications?limit=25&status=PENDING&page=2');
  });
  it('builds the produk review query from status and pagination options', () => {
    service.listAssets({ status: 'PENDING_APPROVAL', page: 3, limit: 20 });
    expect(api.get).toHaveBeenCalledTimes(1);
    expect(api.get).toHaveBeenCalledWith('/assets?limit=20&status=PENDING_APPROVAL&page=3');
  });
  it('loads every produk page so review counts are not capped at the first 100', async () => {
    api.get.mockImplementation((url: unknown) => {
      const page = Number(new URLSearchParams(String(url).split('?')[1]).get('page'));
      return of({
        items: [{ id: `listing-${page}` }],
        meta: { page, limit: 100, total: 3, totalPages: 3 },
      });
    });
    let items: { id: string }[] = [];
    service.listAllAssets().subscribe((result) => (items = result));
    expect(api.get).toHaveBeenCalledTimes(3);
    expect(api.get).toHaveBeenCalledWith('/assets?limit=100&page=3');
    expect(items.map((item) => item.id)).toEqual(['listing-1', 'listing-2', 'listing-3']);
  });
  it('builds a filtered auction order query for Admin Market', () => {
    service.listOrders({
      status: 'PENDING_PAYMENT',
      orderType: 'REVERSE_AUCTION',
      search: '  Buyer Operasional  ',
      page: 2,
      limit: 10,
    });
    expect(api.get).toHaveBeenCalledTimes(1);
    expect(api.get).toHaveBeenCalledWith(
      '/orders?limit=10&status=PENDING_PAYMENT&orderType=REVERSE_AUCTION&search=Buyer+Operasional&page=2',
    );
  });
  it('builds a filtered rental order query for Admin Market', () => {
    service.listRentals({
      status: 'CONFIRMED',
      search: 'Ruang Rapat',
      page: 3,
      limit: 10,
    });
    expect(api.get).toHaveBeenCalledTimes(1);
    expect(api.get).toHaveBeenCalledWith(
      '/rentals?limit=10&status=CONFIRMED&search=Ruang+Rapat&page=3',
    );
  });
  it('loads the aggregate Admin dashboard summary', () => {
    service.getDashboardSummary();
    expect(api.get).toHaveBeenCalledTimes(1);
    expect(api.get).toHaveBeenCalledWith('/admin/dashboard/summary');
  });
  it('marks an eligible payment target as paid with an idempotency key', () => {
    service.markPaymentAsPaid(
      'RENTAL_ORDER',
      'rental-1',
      'Pembayaran simulasi sudah diverifikasi.',
      'mark-paid-key-1',
    );
    expect(api.post).toHaveBeenCalledTimes(1);
    expect(api.post).toHaveBeenCalledWith(
      '/payments/mark-as-paid',
      {
        targetType: 'RENTAL_ORDER',
        targetId: 'rental-1',
        note: 'Pembayaran simulasi sudah diverifikasi.',
      },
      { idempotencyKey: 'mark-paid-key-1' },
    );
  });
  it('downloads a verification document through the authenticated API client', () => {
    service.downloadVerificationDocument('verification-1');
    expect(api.getBlob).toHaveBeenCalledTimes(1);
    expect(api.getBlob).toHaveBeenCalledWith('/verifications/verification-1/document');
  });
  it('submits an explicit review decision and note', () => {
    service.reviewVerification('verification-1', 'REJECT', 'Dokumen tidak terbaca.');
    expect(api.patch).toHaveBeenCalledTimes(1);
    expect(api.patch).toHaveBeenCalledWith('/verifications/verification-1/review', {
      decision: 'REJECT',
      reviewNote: 'Dokumen tidak terbaca.',
    });
  });
  it('submits a produk review decision and seller-facing note', () => {
    service.reviewAsset('asset-1', 'REJECT', 'Foto produk belum memperlihatkan layanan.');
    expect(api.patch).toHaveBeenCalledTimes(1);
    expect(api.patch).toHaveBeenCalledWith('/assets/asset-1/review', {
      decision: 'REJECT',
      reviewNote: 'Foto produk belum memperlihatkan layanan.',
    });
  });
  it('submits an admin cancellation reason for auction orders', () => {
    service.cancelOrder('order-1', 'Data transaksi perlu dikoreksi oleh admin.');
    expect(api.patch).toHaveBeenCalledTimes(1);
    expect(api.patch).toHaveBeenCalledWith('/orders/order-1/cancel', {
      reason: 'Data transaksi perlu dikoreksi oleh admin.',
    });
  });
  it('submits an admin cancellation reason for rental orders', () => {
    service.cancelRental('rental-1', 'Jadwal penyedia perlu diverifikasi ulang.');
    expect(api.patch).toHaveBeenCalledTimes(1);
    expect(api.patch).toHaveBeenCalledWith('/rentals/rental-1/cancel', {
      reason: 'Jadwal penyedia perlu diverifikasi ulang.',
    });
  });
  it('submits a completion note for auction orders', () => {
    service.completeOrder('order-1', 'Layanan pengiriman selesai sesuai jadwal.');
    expect(api.patch).toHaveBeenCalledTimes(1);
    expect(api.patch).toHaveBeenCalledWith('/orders/order-1/complete', {
      completionNote: 'Layanan pengiriman selesai sesuai jadwal.',
    });
  });
  it('submits a completion note for rental orders', () => {
    service.completeRental('rental-1', 'Ruangan telah dikembalikan dengan baik.');
    expect(api.patch).toHaveBeenCalledTimes(1);
    expect(api.patch).toHaveBeenCalledWith('/rentals/rental-1/complete', {
      completionNote: 'Ruangan telah dikembalikan dengan baik.',
    });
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
    expect(api.get).toHaveBeenCalledTimes(1);
    expect(api.get).toHaveBeenCalledWith(
      '/admin/dashboard/operations/storage/cleanup-runs?namespace=LISTINGS&mode=DELETE&trigger=ADMIN&status=PARTIAL&page=2&limit=10',
    );
  });
  it('builds a filtered and paginated audit log query', () => {
    service.listAuditLogs({
      action: 'ORDER_COMPLETE',
      actorId: '30000000-0000-4000-8000-000000000001',
      entityType: 'ORDER',
      entityId: 'order-17',
      from: '2026-08-01T00:00:00.000Z',
      to: '2026-08-04T23:59:59.999Z',
      page: 2,
      limit: 20,
    });
    expect(api.get).toHaveBeenCalledTimes(1);
    expect(api.get).toHaveBeenCalledWith(
      '/audit-logs?action=ORDER_COMPLETE&actorId=30000000-0000-4000-8000-000000000001&entityType=ORDER&entityId=order-17&from=2026-08-01T00%3A00%3A00.000Z&to=2026-08-04T23%3A59%3A59.999Z&page=2&limit=20',
    );
  });
  it('loads one audit log for operational inspection', () => {
    service.getAuditLog('audit-log-1');
    expect(api.get).toHaveBeenCalledTimes(1);
    expect(api.get).toHaveBeenCalledWith('/audit-logs/audit-log-1');
  });
  it('runs destructive storage cleanup with an idempotency key', () => {
    const request = {
      namespace: 'VERIFICATIONS' as const,
      minimumAgeHours: 48,
      batchSize: 25,
    };
    service.runStorageCleanup(request, 'cleanup-idempotency-key');
    expect(api.post).toHaveBeenCalledTimes(1);
    expect(api.post).toHaveBeenCalledWith('/admin/dashboard/operations/storage/cleanup', request, {
      idempotencyKey: 'cleanup-idempotency-key',
    });
  });
});
