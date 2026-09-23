import { signal } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { of, throwError } from 'rxjs';

import { AdminApiService } from '../../core/admin-api.service';
import { AdminMarketplaceApiService } from '../../core/admin-marketplace-api.service';
import {
  AuditLog,
  MarketplaceConfig,
  Order,
  PageResult,
  Payment,
  StorageCleanupRun,
  StorageDiagnostics,
  User,
  WalletTransaction,
} from '../../core/models';
import { SessionMode, SessionService } from '../../core/session.service';
import { WorkspaceStoreService } from '../../core/workspace-store.service';
import { AdminOperationsPage } from './admin-operations-page';

const admin: User = {
  id: 'admin-storage-1',
  name: 'Admin Storage',
  email: 'admin.storage@imaniprima.local',
  verificationStatus: 'VERIFIED',
  status: 'ACTIVE',
  roles: ['ADMIN'],
};

const pendingOrder: Order = {
  id: 'order-market-1',
  orderType: 'REVERSE_AUCTION',
  auctionId: 'auction-market-1',
  winningBidId: 'bid-market-1',
  buyerId: 'buyer-market-1',
  vendorId: 'seller-market-1',
  amount: 850000,
  currency: 'IDR',
  status: 'PENDING_PAYMENT',
  createdAt: '2026-08-04T03:00:00.000Z',
  auction: {
    id: 'auction-market-1',
    title: 'Pengadaan kendaraan operasional',
    auctionType: 'REVERSE',
    status: 'CLOSED',
    startAt: '2026-08-03T01:00:00.000Z',
    endAt: '2026-08-04T01:00:00.000Z',
  },
};

const markAsPaidConfig: MarketplaceConfig = {
  id: 'marketplace-config-1',
  listingApprovalRequired: true,
  sellerKybRequired: true,
  buyerKycRequired: true,
  buyerKycThresholdAmount: 5000000,
  marketplaceMode: 'MULTI_SELLER',
  defaultCurrency: 'IDR',
  paymentSimulationMode: 'MARK_AS_PAID',
};

function pageResult<T>(items: T[], page = 1): PageResult<T> {
  return {
    items,
    meta: {
      page,
      limit: 10,
      total: items.length,
      totalPages: items.length ? 1 : 0,
    },
  };
}

function cleanupRun(overrides: Partial<StorageCleanupRun> = {}): StorageCleanupRun {
  return {
    id: 'cleanup-run-1',
    namespace: 'LISTINGS',
    mode: 'DRY_RUN',
    trigger: 'ADMIN',
    status: 'SUCCEEDED',
    actorId: admin.id,
    minimumAgeHours: 24,
    batchSize: 100,
    startedAt: '2026-08-04T01:00:00.000Z',
    completedAt: '2026-08-04T01:00:01.000Z',
    failureCode: null,
    lease: null,
    result: {
      scanned: 6,
      eligible: 3,
      orphaned: 2,
      planned: 2,
      attempted: 0,
      deleted: 0,
      alreadyMissing: 0,
      failed: 0,
      deferred: 0,
      cutoff: '2026-08-03T01:00:00.000Z',
    },
    actor: {
      id: admin.id,
      name: admin.name,
      email: admin.email,
    },
    ...overrides,
  };
}

function auditLog(overrides: Partial<AuditLog> = {}): AuditLog {
  return {
    id: 'audit-log-1',
    actorId: admin.id,
    actorRole: 'ADMIN',
    action: 'ORDER_COMPLETE',
    entityType: 'ORDER',
    entityId: 'order-1',
    statusCode: 200,
    ipAddress: '127.0.0.1',
    userAgent: 'Jasmine',
    metadata: {
      method: 'PATCH',
      path: '/api/v1/orders/order-1/complete',
      requestId: 'request-1',
      responseMessage: 'Order completed',
    },
    createdAt: '2026-08-04T02:00:00.000Z',
    actor: {
      id: admin.id,
      name: admin.name,
      email: admin.email,
      verificationStatus: admin.verificationStatus,
    },
    ...overrides,
  };
}

function namespaceDiagnostics(namespace: 'fulfillment-evidence' | 'listings' | 'verifications') {
  return {
    namespace,
    minimumOrphanAgeHours: namespace === 'listings' ? 48 : namespace === 'verifications' ? 72 : 24,
    inventory: { available: true, objects: 6, bytes: 4096 },
    references: {
      databaseFields: 4,
      managedFields: 4,
      managedObjects: 4,
      duplicateManagedFields: 0,
      externalFields: 0,
      invalidFields: 0,
      missingObjects: 0,
    },
    orphaned: { objects: 2, bytes: 1024, eligibleObjects: 2, eligibleBytes: 1024 },
    cleanup: {
      status: 'SUCCEEDED' as const,
      currentRunStartedAt: null,
      currentRunLeaseExpiresAt: null,
      lastRun: null,
    },
  };
}

function diagnostics(): StorageDiagnostics {
  return {
    generatedAt: '2026-08-04T01:30:00.000Z',
    provider: { name: 'local', status: 'ok', reason: null },
    status: 'WARNING',
    totals: {
      storedObjects: 18,
      storedBytes: 12288,
      managedReferences: 12,
      externalReferences: 0,
      invalidReferences: 0,
      missingReferences: 0,
      orphanObjects: 6,
      eligibleOrphanObjects: 6,
    },
    namespaces: {
      'fulfillment-evidence': namespaceDiagnostics('fulfillment-evidence'),
      listings: namespaceDiagnostics('listings'),
      verifications: namespaceDiagnostics('verifications'),
    },
    alerts: [
      {
        code: 'STORAGE_ELIGIBLE_ORPHANS',
        severity: 'WARNING',
        message: 'Eligible orphan objects found',
        namespace: 'listings',
        count: 2,
      },
    ],
  };
}

describe('AdminOperationsPage storage operations', () => {
  let fixture: ComponentFixture<AdminOperationsPage>;
  let component: AdminOperationsPage;
  let adminApi: jasmine.SpyObj<AdminApiService>;
  let marketplaceApi: jasmine.SpyObj<AdminMarketplaceApiService>;
  let sessionMode: ReturnType<typeof signal<SessionMode>>;

  beforeEach(async () => {
    const emptyPage = pageResult<never>([]);
    const historyRun = cleanupRun({
      mode: 'DELETE',
      result: { ...cleanupRun().result!, deleted: 2 },
    });

    sessionMode = signal<SessionMode>('api');
    adminApi = jasmine.createSpyObj<AdminApiService>('AdminApiService', [
      'listAssets',
      'listAuctions',
      'listBids',
      'getDashboardSummary',
      'listOrders',
      'listRentals',
      'listPayments',
      'listServiceRequests',
      'listVerifications',
      'listWalletTransactions',
      'listNotifications',
      'listAuditLogs',
      'getAuditLog',
      'getStorageDiagnostics',
      'listStorageCleanupRuns',
      'previewStorageCleanup',
      'runStorageCleanup',
      'markPaymentAsPaid',
      'cancelOrder',
      'completeOrder',
    ]);
    adminApi.listAssets.and.returnValue(of(emptyPage));
    adminApi.listAuctions.and.returnValue(of(emptyPage));
    adminApi.listBids.and.returnValue(of(emptyPage));
    adminApi.getDashboardSummary.and.returnValue(
      of({
        orders: {
          auctionOrdersByStatus: { PENDING_PAYMENT: 11 },
          rentalOrdersByStatus: { CONFIRMED: 1 },
        },
      }),
    );
    adminApi.listOrders.and.returnValue(of(emptyPage));
    adminApi.listRentals.and.returnValue(of(emptyPage));
    adminApi.listPayments.and.returnValue(of(emptyPage));
    adminApi.listServiceRequests.and.returnValue(of(emptyPage));
    adminApi.listVerifications.and.returnValue(of(emptyPage));
    adminApi.listWalletTransactions.and.returnValue(of(emptyPage));
    adminApi.listNotifications.and.returnValue(of(emptyPage));
    adminApi.listAuditLogs.and.returnValue(of(pageResult([auditLog()])));
    adminApi.getAuditLog.and.returnValue(of(auditLog()));
    adminApi.getStorageDiagnostics.and.returnValue(of(diagnostics()));
    adminApi.listStorageCleanupRuns.and.returnValue(of(pageResult([historyRun])));
    adminApi.previewStorageCleanup.and.returnValue(of(cleanupRun()));
    adminApi.runStorageCleanup.and.returnValue(
      of(
        cleanupRun({
          mode: 'DELETE',
          result: { ...cleanupRun().result!, attempted: 2, deleted: 2 },
        }),
      ),
    );
    adminApi.markPaymentAsPaid.and.returnValue(
      of({
        id: 'payment-marked-paid-1',
        payerId: pendingOrder.buyerId,
        markedPaidById: admin.id,
        targetType: 'AUCTION_ORDER',
        simulationMode: 'MARK_AS_PAID',
        orderId: pendingOrder.id,
        amount: pendingOrder.amount,
        currency: pendingOrder.currency,
        status: 'SUCCEEDED',
        paidAt: '2026-08-04T11:00:00.000Z',
        createdAt: '2026-08-04T11:00:00.000Z',
        updatedAt: '2026-08-04T11:00:00.000Z',
      }),
    );
    adminApi.cancelOrder.and.returnValue(of({ ...pendingOrder, status: 'CANCELLED' }));
    adminApi.completeOrder.and.returnValue(of({ ...pendingOrder, status: 'COMPLETED' }));
    marketplaceApi = jasmine.createSpyObj<AdminMarketplaceApiService>(
      'AdminMarketplaceApiService',
      ['getConfig'],
    );
    marketplaceApi.getConfig.and.returnValue(of(markAsPaidConfig));

    await TestBed.configureTestingModule({
      imports: [AdminOperationsPage],
      providers: [
        provideRouter([]),
        {
          provide: SessionService,
          useValue: {
            user: signal({ ...admin }),
            mode: sessionMode,
          },
        },
        {
          provide: WorkspaceStoreService,
          useValue: {
            assets: signal([]),
            auctions: signal([]),
            bids: signal([]),
            orders: signal([]),
            rentals: signal([]),
            payments: signal([]),
            serviceRequests: signal([]),
            verifications: signal([]),
            walletTransactions: signal([]),
            notifications: signal([]),
          },
        },
        { provide: AdminApiService, useValue: adminApi },
        { provide: AdminMarketplaceApiService, useValue: marketplaceApi },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(AdminOperationsPage);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('loads diagnostics and namespace history when storage is opened', () => {
    component.setSection('storage');
    fixture.detectChanges();

    expect(adminApi.getStorageDiagnostics).toHaveBeenCalledTimes(1);
    expect(adminApi.listStorageCleanupRuns).toHaveBeenCalledWith({
      namespace: 'LISTINGS',
      mode: undefined,
      trigger: undefined,
      status: undefined,
      page: 1,
      limit: 10,
    });
    expect(component.storageMinimumAgeHours()).toBe(48);
    expect(fixture.nativeElement.querySelector('.storage-intro h2')?.textContent).toContain(
      'Integritas penyimpanan',
    );
    expect(fixture.nativeElement.querySelector('.storage-health[role="status"]')).not.toBeNull();
    expect(fixture.nativeElement.textContent).toContain('Temuan integritas');
    expect(fixture.nativeElement.textContent).toContain('Media listing');
  });

  it('keeps diagnostics available when cleanup history fails and recovers on refresh', () => {
    adminApi.listStorageCleanupRuns.and.returnValues(
      throwError(() => new HttpErrorResponse({ status: 503 })),
      of(pageResult([cleanupRun()])),
    );

    component.setSection('storage');
    fixture.detectChanges();

    expect(component.storageDiagnostics()).not.toBeNull();
    expect(component.storageHistoryError()).toContain('Riwayat cleanup tidak dapat dimuat');
    expect(component.storageRuns()).toEqual([]);
    expect(fixture.nativeElement.textContent).toContain('Integritas penyimpanan');

    component.loadStorage();
    fixture.detectChanges();

    expect(component.storageHistoryError()).toBeNull();
    expect(component.storageRuns()).toHaveSize(1);
  });

  it('clears rows from another namespace when history refresh fails', () => {
    component.setSection('storage');
    expect(component.storageRuns()).toHaveSize(1);
    adminApi.listStorageCleanupRuns.and.returnValue(
      throwError(() => new HttpErrorResponse({ status: 503 })),
    );

    component.setStorageNamespace('VERIFICATIONS');
    fixture.detectChanges();

    expect(component.storageRuns()).toEqual([]);
    expect(component.storageHistoryError()).toContain('Riwayat cleanup tidak dapat diperbarui');
    expect(fixture.nativeElement.textContent).not.toContain('2 dihapus');
  });

  it('opens fulfillment evidence diagnostics with its retention defaults', () => {
    component.setSection('storage');
    component.setStorageNamespace('FULFILLMENT_EVIDENCE');
    fixture.detectChanges();

    expect(component.selectedStorageReport()?.namespace).toBe('fulfillment-evidence');
    expect(component.storageMinimumAgeHours()).toBe(24);
    expect(adminApi.listStorageCleanupRuns.calls.mostRecent().args[0]).toEqual({
      namespace: 'FULFILLMENT_EVIDENCE',
      mode: undefined,
      trigger: undefined,
      status: undefined,
      page: 1,
      limit: 10,
    });
    expect(fixture.nativeElement.textContent).toContain('Bukti pemenuhan');
  });

  it('requires a current dry-run before destructive cleanup', () => {
    component.setSection('storage');

    expect(component.canRunStorageCleanup()).toBeFalse();
    component.runStoragePreview();

    expect(adminApi.previewStorageCleanup).toHaveBeenCalledOnceWith({
      namespace: 'LISTINGS',
      minimumAgeHours: 48,
      batchSize: 100,
    });
    expect(component.canRunStorageCleanup()).toBeTrue();

    component.openCleanupConfirmation();
    expect(component.cleanupConfirmationOpen()).toBeTrue();
    component.confirmStorageCleanup();

    expect(adminApi.runStorageCleanup).toHaveBeenCalledTimes(1);
    expect(adminApi.runStorageCleanup.calls.mostRecent().args[0]).toEqual({
      namespace: 'LISTINGS',
      minimumAgeHours: 48,
      batchSize: 100,
    });
    expect(adminApi.runStorageCleanup.calls.mostRecent().args[1]).toBeTruthy();
    expect(component.cleanupConfirmationOpen()).toBeFalse();
    expect(component.storageNotice()).toContain('2 objek dihapus');
  });

  it('invalidates the cleanup permission when a previewed parameter changes', () => {
    component.setSection('storage');
    component.runStoragePreview();
    expect(component.canRunStorageCleanup()).toBeTrue();

    component.updateStorageBatchSize({ target: { value: '25' } } as unknown as Event);

    expect(component.storagePreview()).toBeNull();
    expect(component.canRunStorageCleanup()).toBeFalse();
  });

  it('invalidates an earlier preview when a repeated dry-run fails', () => {
    component.setSection('storage');
    component.runStoragePreview();
    expect(component.canRunStorageCleanup()).toBeTrue();
    adminApi.previewStorageCleanup.and.returnValue(
      throwError(() => new HttpErrorResponse({ status: 503 })),
    );

    component.runStoragePreview();

    expect(component.storagePreview()).toBeNull();
    expect(component.canRunStorageCleanup()).toBeFalse();
    expect(component.storageError()).toContain('Pratinjau cleanup tidak dapat dijalankan');
  });

  it('reuses the cleanup idempotency key when an uncertain network failure is retried', () => {
    const completed = cleanupRun({
      mode: 'DELETE',
      result: { ...cleanupRun().result!, attempted: 2, deleted: 2 },
    });
    adminApi.runStorageCleanup.and.returnValues(
      throwError(() => new HttpErrorResponse({ status: 0 })),
      of(completed),
    );
    component.setSection('storage');
    component.runStoragePreview();
    component.openCleanupConfirmation();
    component.confirmStorageCleanup();
    const firstKey = adminApi.runStorageCleanup.calls.argsFor(0)[1];

    expect(component.cleanupConfirmationOpen()).toBeFalse();
    expect(component.storageError()).toContain('Backend tidak dapat dijangkau');

    component.openCleanupConfirmation();
    component.confirmStorageCleanup();
    const retryKey = adminApi.runStorageCleanup.calls.argsFor(1)[1];

    expect(retryKey).toBe(firstKey);
    expect(component.storageNotice()).toContain('2 objek dihapus');
  });

  it('reports a partially successful cleanup without leaving an active preview', () => {
    adminApi.runStorageCleanup.and.returnValue(
      of(
        cleanupRun({
          mode: 'DELETE',
          status: 'PARTIAL',
          result: { ...cleanupRun().result!, attempted: 2, deleted: 1, failed: 1 },
        }),
      ),
    );
    component.setSection('storage');
    component.runStoragePreview();
    component.openCleanupConfirmation();
    component.confirmStorageCleanup();

    expect(component.storageNotice()).toBe('Cleanup selesai. 1 objek dihapus, 1 gagal.');
    expect(component.storagePreview()).toBeNull();
    expect(component.canRunStorageCleanup()).toBeFalse();
  });

  it('loads and filters the audit trail only when Activity is opened', () => {
    expect(adminApi.listAuditLogs).not.toHaveBeenCalled();

    component.setSection('activity');
    fixture.detectChanges();

    expect(adminApi.listAuditLogs).toHaveBeenCalledOnceWith({
      action: undefined,
      entityType: undefined,
      actorId: undefined,
      entityId: undefined,
      from: undefined,
      to: undefined,
      page: 1,
      limit: 20,
    });
    expect(fixture.nativeElement.textContent).toContain('Pesanan ditandai selesai');
    expect(fixture.nativeElement.textContent).toContain('Admin Storage');

    component.updateAuditActionFilter({
      target: { value: 'payment_mark_paid' },
    } as unknown as Event);
    component.updateAuditEntityTypeFilter({ target: { value: 'PAYMENT' } } as unknown as Event);
    component.updateAuditEntityIdFilter({ target: { value: 'payment-1' } } as unknown as Event);
    component.applyAuditFilters();

    expect(adminApi.listAuditLogs.calls.mostRecent().args[0]).toEqual({
      action: 'PAYMENT_MARK_PAID',
      entityType: 'PAYMENT',
      actorId: undefined,
      entityId: 'payment-1',
      from: undefined,
      to: undefined,
      page: 1,
      limit: 20,
    });
    expect(component.auditActivityTitle('ASSET_SUBMIT')).toBe('Listing diajukan untuk ditinjau');
    expect(component.auditEntityLabel('ORDER')).toBe('Pesanan lelang');
  });

  it('applies server-side Market search and status filters to both order sources', () => {
    adminApi.listOrders.calls.reset();
    adminApi.listRentals.calls.reset();
    component.marketStatusFilter.set('CONFIRMED');
    component.updateMarketSearchInput({
      target: { value: '  Buyer Operasional  ' },
    } as unknown as Event);

    component.applyMarketFilters();

    expect(adminApi.listOrders).toHaveBeenCalledOnceWith({
      status: 'CONFIRMED',
      search: 'Buyer Operasional',
      page: 1,
      limit: 10,
    });
    expect(adminApi.listRentals).toHaveBeenCalledOnceWith({
      status: 'CONFIRMED',
      search: 'Buyer Operasional',
      page: 1,
      limit: 10,
    });
    expect(component.marketSearch()).toBe('Buyer Operasional');
    expect(component.pendingFulfillment()).toBe(12);
    expect(component.priorityWorkCount()).toBe(12);
  });

  it('moves only the requested Market page before refreshing both result sets', () => {
    adminApi.listOrders.calls.reset();
    adminApi.listRentals.calls.reset();
    component.orderMeta.set({ page: 1, limit: 10, total: 24, totalPages: 3 });
    component.rentalMeta.set({ page: 1, limit: 10, total: 4, totalPages: 1 });

    component.nextOrderPage();

    expect(adminApi.listOrders).toHaveBeenCalledOnceWith({
      status: undefined,
      search: undefined,
      page: 2,
      limit: 10,
    });
    expect(adminApi.listRentals).toHaveBeenCalledOnceWith({
      status: undefined,
      search: undefined,
      page: 1,
      limit: 10,
    });
  });

  it('returns to the last valid Market page when a filtered page becomes empty', () => {
    adminApi.listOrders.calls.reset();
    adminApi.listRentals.calls.reset();
    adminApi.listOrders.and.returnValues(
      of({ items: [], meta: { page: 2, limit: 10, total: 9, totalPages: 1 } }),
      of({ items: [], meta: { page: 1, limit: 10, total: 9, totalPages: 1 } }),
    );
    component.orderMeta.set({ page: 2, limit: 10, total: 11, totalPages: 2 });

    component.loadMarket();

    expect(adminApi.listOrders).toHaveBeenCalledTimes(2);
    expect(adminApi.listOrders.calls.mostRecent().args[0]?.page).toBe(1);
    expect(component.orderMeta().page).toBe(1);
  });

  it('keeps a Market loading failure separate from the general operations error', () => {
    adminApi.listOrders.and.returnValue(throwError(() => new HttpErrorResponse({ status: 503 })));

    component.loadMarket();
    fixture.detectChanges();

    expect(component.marketError()).toContain('Daftar transaksi');
    expect(component.error()).toBeNull();
    expect(fixture.nativeElement.textContent).not.toContain('Coba lagi');

    component.setSection('orders');
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Coba lagi');
  });

  it('presents payment and wallet records as a simulated finance register', () => {
    const payments: Payment[] = [
      {
        id: 'payment-success-1',
        payerId: 'buyer-finance-1',
        targetType: 'RENTAL_ORDER',
        rentalOrderId: 'rental-finance-1',
        simulationMode: 'WALLET',
        amount: 650000,
        currency: 'IDR',
        status: 'SUCCEEDED',
        receiptNumber: 'SIM-2026-0001',
        paidAt: '2026-08-04T09:30:00.000Z',
        createdAt: '2026-08-04T09:29:00.000Z',
        updatedAt: '2026-08-04T09:30:00.000Z',
      },
      {
        id: 'payment-pending-1',
        payerId: 'buyer-finance-2',
        targetType: 'AUCTION_ORDER',
        orderId: 'order-finance-1',
        simulationMode: 'MARK_AS_PAID',
        amount: 850000,
        currency: 'IDR',
        status: 'PENDING',
        createdAt: '2026-08-04T10:00:00.000Z',
        updatedAt: '2026-08-04T10:00:00.000Z',
      },
    ];
    const walletTransactions: WalletTransaction[] = [
      {
        id: 'wallet-top-up-1',
        walletId: 'wallet-1',
        userId: 'buyer-finance-1',
        type: 'TOP_UP',
        status: 'SUCCEEDED',
        amount: 1000000,
        currency: 'IDR',
        balanceBefore: 0,
        balanceAfter: 1000000,
        description: 'Top up saldo demo',
        createdAt: '2026-08-04T09:00:00.000Z',
      },
      {
        id: 'wallet-payment-1',
        walletId: 'wallet-1',
        userId: 'buyer-finance-1',
        type: 'PAYMENT',
        status: 'SUCCEEDED',
        amount: 650000,
        currency: 'IDR',
        balanceBefore: 1000000,
        balanceAfter: 350000,
        description: 'Pembayaran sewa',
        createdAt: '2026-08-04T09:30:00.000Z',
      },
    ];

    component.payments.set(payments);
    component.walletTransactions.set(walletTransactions);
    component.setSection('finance');
    fixture.detectChanges();

    expect(component.successfulPaymentAmount()).toBe(650000);
    expect(component.pendingPaymentAmount()).toBe(850000);
    expect(component.walletPaymentAmount()).toBe(650000);
    expect(fixture.nativeElement.textContent).toContain('Lingkungan pembayaran simulasi');
    expect(fixture.nativeElement.textContent).toContain('Bukti SIM-2026-0001');
    expect(fixture.nativeElement.textContent).toContain('Top up saldo demo');
  });

  it('loads eligible pending targets when the finance workspace opens', () => {
    adminApi.listOrders.and.returnValue(of(pageResult([pendingOrder])));

    component.settlementLoaded.set(false);
    component.setSection('finance');
    fixture.detectChanges();

    expect(marketplaceApi.getConfig).toHaveBeenCalled();
    expect(adminApi.listOrders).toHaveBeenCalledWith({
      status: 'PENDING_PAYMENT',
      page: 1,
      limit: 100,
    });
    expect(component.markAsPaidEnabled()).toBeTrue();
    expect(component.settlementTargets()).toHaveSize(1);
    expect(fixture.nativeElement.textContent).toContain('Pengadaan kendaraan operasional');
    expect(fixture.nativeElement.textContent).toContain('Tandai lunas');
  });

  it('confirms mark-as-paid with an optional note and refreshes the queue', () => {
    component.marketplaceConfig.set(markAsPaidConfig);
    component.settlementOrders.set([pendingOrder]);
    const target = component.settlementTargets()[0];

    component.requestMarkSettlementPaid(target);
    component.updateMarkAsPaidNote({
      target: { value: 'Pembayaran simulasi telah diperiksa oleh Admin.' },
    } as unknown as Event);
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent).toContain('Tandai transaksi ini sebagai lunas?');
    component.confirmMarkAsPaid();

    expect(adminApi.markPaymentAsPaid).toHaveBeenCalledTimes(1);
    expect(adminApi.markPaymentAsPaid.calls.mostRecent().args.slice(0, 3)).toEqual([
      'AUCTION_ORDER',
      pendingOrder.id,
      'Pembayaran simulasi telah diperiksa oleh Admin.',
    ]);
    expect(adminApi.markPaymentAsPaid.calls.mostRecent().args[3]).toBeTruthy();
    expect(component.selectedSettlement()).toBeNull();
  });

  it('does not offer mark-as-paid while wallet mode is active', () => {
    component.marketplaceConfig.set({ ...markAsPaidConfig, paymentSimulationMode: 'WALLET' });
    component.settlementOrders.set([pendingOrder]);
    component.settlementLoaded.set(true);
    component.setSection('finance');
    fixture.detectChanges();

    const target = component.settlementTargets()[0];
    expect(component.canMarkSettlementPaid(target)).toBeFalse();
    expect(component.settlementEligibilityLabel(target)).toContain('belum aktif');
    expect(fixture.nativeElement.textContent).toContain('Konfirmasi manual sedang dinonaktifkan');
  });

  it('confirms an admin order cancellation with a reason before calling the API', () => {
    component.requestMarketOrderAction('CANCEL', 'AUCTION', pendingOrder);
    fixture.detectChanges();

    expect(component.marketOrderAction()?.subject).toBe('Pengadaan kendaraan operasional');
    expect(fixture.nativeElement.textContent).toContain('Alasan pembatalan');

    component.confirmMarketOrderAction({
      action: 'CANCEL',
      reason: 'Data transaksi perlu dikoreksi oleh admin.',
    });

    expect(adminApi.cancelOrder).toHaveBeenCalledOnceWith(
      pendingOrder.id,
      'Data transaksi perlu dikoreksi oleh admin.',
    );
    expect(component.marketOrderAction()).toBeNull();
  });

  it('forwards an admin completion note from the Market dialog', () => {
    const confirmedOrder: Order = { ...pendingOrder, status: 'CONFIRMED' };
    component.requestMarketOrderAction('COMPLETE', 'AUCTION', confirmedOrder);
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent).toContain('Catatan pemenuhan');
    component.confirmMarketOrderAction({
      action: 'COMPLETE',
      completionNote: 'Pemenuhan telah diperiksa dan sesuai dengan pesanan.',
    });

    expect(adminApi.completeOrder).toHaveBeenCalledOnceWith(
      confirmedOrder.id,
      'Pemenuhan telah diperiksa dan sesuai dengan pesanan.',
    );
  });

  it('loads the latest audit detail before presenting its metadata', () => {
    component.setSection('activity');
    component.openAuditDetail(auditLog());

    expect(adminApi.getAuditLog).toHaveBeenCalledOnceWith('audit-log-1');
    expect(component.selectedAuditLog()?.metadata?.['requestId']).toBe('request-1');
    expect(component.auditDetailLoading()).toBeFalse();
  });

  it('refreshes storage only while an opened namespace has a running cleanup', () => {
    component.setSection('storage');
    component.storageRuns.set([
      cleanupRun({ status: 'RUNNING', completedAt: null, lease: null, result: null }),
    ]);

    component.refreshRunningStorage();
    expect(adminApi.getStorageDiagnostics).toHaveBeenCalledTimes(2);

    component.setSection('overview');
    component.storageRuns.set([
      cleanupRun({ status: 'RUNNING', completedAt: null, lease: null, result: null }),
    ]);
    component.refreshRunningStorage();

    expect(adminApi.getStorageDiagnostics).toHaveBeenCalledTimes(2);
  });
});
