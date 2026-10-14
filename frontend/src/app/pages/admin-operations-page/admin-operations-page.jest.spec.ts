import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { signal } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { Subject, of, throwError } from 'rxjs';

import { AdminApiService } from '../../core/admin-api.service';
import { AdminMarketplaceApiService } from '../../core/admin-marketplace-api.service';
import {
  AuditLog,
  MarketplaceConfig,
  Order,
  PageResult,
  Payment,
  RentalOrder,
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

const demoRental: RentalOrder = {
  id: 'rental-demo-1',
  buyerId: 'buyer-demo-1',
  vendorId: 'seller-demo-1',
  assetId: 'asset-demo-1',
  availabilityId: 'availability-demo-1',
  priceAmount: 100000,
  currency: 'IDR',
  status: 'CONFIRMED',
  notes: 'Gudang Timur',
  createdAt: '2026-08-04T03:00:00.000Z',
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
    minimumAgeHours: 48,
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
  let adminApi: {
    [
      K in
        | 'listAssets'
        | 'listAuctions'
        | 'listBids'
        | 'getDashboardSummary'
        | 'listOrders'
        | 'listRentals'
        | 'listPayments'
        | 'listServiceRequests'
        | 'listVerifications'
        | 'listWalletTransactions'
        | 'listNotifications'
        | 'listAuditLogs'
        | 'getAuditLog'
        | 'getStorageDiagnostics'
        | 'listStorageCleanupRuns'
        | 'previewStorageCleanup'
        | 'runStorageCleanup'
        | 'markPaymentAsPaid'
        | 'cancelOrder'
        | 'completeOrder'
    ]: jest.Mock<AdminApiService[K]>;
  };
  let marketplaceApi: { [K in 'getConfig']: jest.Mock<AdminMarketplaceApiService[K]> };
  let sessionMode: ReturnType<typeof signal<SessionMode>>;
  let sessionUser: ReturnType<typeof signal<User>>;

  beforeEach(async () => {
    const emptyPage = pageResult<never>([]);
    const historyRun = cleanupRun({
      mode: 'DELETE',
      result: { ...cleanupRun().result!, deleted: 2 },
    });

    sessionMode = signal<SessionMode>('api');
    sessionUser = signal<User>({ ...admin });
    adminApi = {
      listAssets: jest.fn<AdminApiService['listAssets']>(),
      listAuctions: jest.fn<AdminApiService['listAuctions']>(),
      listBids: jest.fn<AdminApiService['listBids']>(),
      getDashboardSummary: jest.fn<AdminApiService['getDashboardSummary']>(),
      listOrders: jest.fn<AdminApiService['listOrders']>(),
      listRentals: jest.fn<AdminApiService['listRentals']>(),
      listPayments: jest.fn<AdminApiService['listPayments']>(),
      listServiceRequests: jest.fn<AdminApiService['listServiceRequests']>(),
      listVerifications: jest.fn<AdminApiService['listVerifications']>(),
      listWalletTransactions: jest.fn<AdminApiService['listWalletTransactions']>(),
      listNotifications: jest.fn<AdminApiService['listNotifications']>(),
      listAuditLogs: jest.fn<AdminApiService['listAuditLogs']>(),
      getAuditLog: jest.fn<AdminApiService['getAuditLog']>(),
      getStorageDiagnostics: jest.fn<AdminApiService['getStorageDiagnostics']>(),
      listStorageCleanupRuns: jest.fn<AdminApiService['listStorageCleanupRuns']>(),
      previewStorageCleanup: jest.fn<AdminApiService['previewStorageCleanup']>(),
      runStorageCleanup: jest.fn<AdminApiService['runStorageCleanup']>(),
      markPaymentAsPaid: jest.fn<AdminApiService['markPaymentAsPaid']>(),
      cancelOrder: jest.fn<AdminApiService['cancelOrder']>(),
      completeOrder: jest.fn<AdminApiService['completeOrder']>(),
    };
    adminApi.listAssets.mockReturnValue(of(emptyPage));
    adminApi.listAuctions.mockReturnValue(of(emptyPage));
    adminApi.listBids.mockReturnValue(of(emptyPage));
    adminApi.getDashboardSummary.mockReturnValue(
      of({
        orders: {
          auctionOrdersByStatus: { PENDING_PAYMENT: 11 },
          rentalOrdersByStatus: { CONFIRMED: 1 },
        },
      }),
    );
    adminApi.listOrders.mockReturnValue(of(emptyPage));
    adminApi.listRentals.mockReturnValue(of(emptyPage));
    adminApi.listPayments.mockReturnValue(of(emptyPage));
    adminApi.listServiceRequests.mockReturnValue(of(emptyPage));
    adminApi.listVerifications.mockReturnValue(of(emptyPage));
    adminApi.listWalletTransactions.mockReturnValue(of(emptyPage));
    adminApi.listNotifications.mockReturnValue(of(emptyPage));
    adminApi.listAuditLogs.mockReturnValue(of(pageResult([auditLog()])));
    adminApi.getAuditLog.mockReturnValue(of(auditLog()));
    adminApi.getStorageDiagnostics.mockReturnValue(of(diagnostics()));
    adminApi.listStorageCleanupRuns.mockReturnValue(of(pageResult([historyRun])));
    adminApi.previewStorageCleanup.mockImplementation((request) => of(cleanupRun({ ...request })));
    adminApi.runStorageCleanup.mockReturnValue(
      of(
        cleanupRun({
          mode: 'DELETE',
          result: { ...cleanupRun().result!, attempted: 2, deleted: 2 },
        }),
      ),
    );
    adminApi.markPaymentAsPaid.mockReturnValue(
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
    adminApi.cancelOrder.mockReturnValue(of({ ...pendingOrder, status: 'CANCELLED' }));
    adminApi.completeOrder.mockReturnValue(of({ ...pendingOrder, status: 'COMPLETED' }));
    marketplaceApi = { getConfig: jest.fn<AdminMarketplaceApiService['getConfig']>() };
    marketplaceApi.getConfig.mockReturnValue(of(markAsPaidConfig));

    await TestBed.configureTestingModule({
      imports: [AdminOperationsPage],
      providers: [
        provideRouter([]),
        {
          provide: SessionService,
          useValue: {
            user: sessionUser,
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

  it('tracks diagnostics and history loading independently without starting cleanup', () => {
    const diagnosticResponse = new Subject<StorageDiagnostics>();
    const historyResponse = new Subject<PageResult<StorageCleanupRun>>();
    adminApi.getStorageDiagnostics.mockReturnValue(diagnosticResponse);
    adminApi.listStorageCleanupRuns.mockReturnValue(historyResponse);

    component.setSection('storage');
    expect(component.storageLoading()).toBe(true);
    expect(component.storageHistoryLoading()).toBe(true);

    diagnosticResponse.next(diagnostics());
    diagnosticResponse.complete();
    expect(component.storageLoading()).toBe(false);
    expect(component.storageHistoryLoading()).toBe(true);
    expect(component.storageMinimumAgeHours()).toBe(48);

    historyResponse.next(pageResult([cleanupRun()]));
    historyResponse.complete();
    expect(component.storageHistoryLoading()).toBe(false);
    expect(adminApi.previewStorageCleanup).not.toHaveBeenCalled();
    expect(adminApi.runStorageCleanup).not.toHaveBeenCalled();
  });

  it('cancels older full reads so late responses cannot overwrite refreshed storage', () => {
    const oldDiagnostics = new Subject<StorageDiagnostics>();
    const oldHistory = new Subject<PageResult<StorageCleanupRun>>();
    const latestDiagnostics = new Subject<StorageDiagnostics>();
    const latestHistory = new Subject<PageResult<StorageCleanupRun>>();
    [oldDiagnostics, latestDiagnostics].forEach((response) =>
      adminApi.getStorageDiagnostics.mockReturnValueOnce(response),
    );
    [oldHistory, latestHistory].forEach((response) =>
      adminApi.listStorageCleanupRuns.mockReturnValueOnce(response),
    );

    component.setSection('storage');
    component.loadStorage();
    expect(oldDiagnostics.observed).toBe(false);
    expect(oldHistory.observed).toBe(false);

    oldDiagnostics.error(new HttpErrorResponse({ status: 503 }));
    oldHistory.next(pageResult([cleanupRun({ id: 'obsolete-run' })]));
    expect(component.storageLoading()).toBe(true);
    expect(component.storageHistoryLoading()).toBe(true);
    expect(component.storageError()).toBeNull();
    expect(component.storageRuns()).toEqual([]);

    latestDiagnostics.next({ ...diagnostics(), status: 'HEALTHY' });
    latestDiagnostics.complete();
    latestHistory.next(pageResult([cleanupRun({ id: 'latest-run' })]));
    latestHistory.complete();
    expect(component.storageDiagnostics()?.status).toBe('HEALTHY');
    expect(component.storageRuns()[0].id).toBe('latest-run');
  });

  it('keeps the current namespace history when the initial history arrives late', () => {
    const diagnosticResponse = new Subject<StorageDiagnostics>();
    const listingHistory = new Subject<PageResult<StorageCleanupRun>>();
    const verificationHistory = new Subject<PageResult<StorageCleanupRun>>();
    adminApi.getStorageDiagnostics.mockReturnValue(diagnosticResponse);
    [listingHistory, verificationHistory].forEach((response) =>
      adminApi.listStorageCleanupRuns.mockReturnValueOnce(response),
    );

    component.setSection('storage');
    component.setStorageNamespace('VERIFICATIONS');
    expect(listingHistory.observed).toBe(false);
    verificationHistory.next(pageResult([cleanupRun({ namespace: 'VERIFICATIONS' })]));
    verificationHistory.complete();
    diagnosticResponse.next(diagnostics());
    diagnosticResponse.complete();
    listingHistory.next(pageResult([cleanupRun({ id: 'obsolete-listing-run' })]));

    expect(component.selectedStorageReport()?.namespace).toBe('verifications');
    expect(component.storageMinimumAgeHours()).toBe(72);
    expect(component.storageRuns()[0].namespace).toBe('VERIFICATIONS');
    expect(component.storageHistoryMeta().page).toBe(1);
  });

  it('cancels obsolete filter reads without ending the latest loading state', () => {
    component.setSection('storage');
    const oldHistory = new Subject<PageResult<StorageCleanupRun>>();
    const latestHistory = new Subject<PageResult<StorageCleanupRun>>();
    [oldHistory, latestHistory].forEach((response) =>
      adminApi.listStorageCleanupRuns.mockReturnValueOnce(response),
    );

    component.updateStorageModeFilter({ target: { value: 'DELETE' } } as unknown as Event);
    component.updateStorageStatusFilter({ target: { value: 'FAILED' } } as unknown as Event);
    expect(oldHistory.observed).toBe(false);
    oldHistory.error(new HttpErrorResponse({ status: 503 }));
    expect(component.storageHistoryLoading()).toBe(true);
    expect(component.storageHistoryError()).toBeNull();
    expect(component.storageRuns()).toEqual([]);
    expect(adminApi.listStorageCleanupRuns.mock.calls.at(-1)![0]).toEqual({
      namespace: 'LISTINGS',
      mode: 'DELETE',
      status: 'FAILED',
      trigger: undefined,
      page: 1,
      limit: 10,
    });

    latestHistory.next(pageResult([cleanupRun({ mode: 'DELETE', status: 'FAILED' })]));
    latestHistory.complete();
    expect(component.storageHistoryLoading()).toBe(false);
    expect(component.storageRuns()[0].status).toBe('FAILED');
  });

  it('cancels pending reads on tab leave and reloads interrupted history on return', () => {
    const oldHistory = new Subject<PageResult<StorageCleanupRun>>();
    [oldHistory, of(pageResult([cleanupRun()]))].forEach((response) =>
      adminApi.listStorageCleanupRuns.mockReturnValueOnce(response),
    );

    component.setSection('storage');
    expect(component.storageDiagnostics()).not.toBeNull();
    component.setSection('overview');
    expect(oldHistory.observed).toBe(false);
    expect(component.storageHistoryLoading()).toBe(false);
    oldHistory.next(pageResult([cleanupRun({ id: 'obsolete-run' })]));
    expect(component.storageRuns()).toEqual([]);

    component.setSection('storage');
    expect(adminApi.listStorageCleanupRuns).toHaveBeenCalledTimes(2);
    expect(component.storageRuns()[0].id).toBe('cleanup-run-1');
  });

  it('cancels all read subscriptions when the page is destroyed', () => {
    const diagnosticResponse = new Subject<StorageDiagnostics>();
    const historyResponse = new Subject<PageResult<StorageCleanupRun>>();
    adminApi.getStorageDiagnostics.mockReturnValue(diagnosticResponse);
    adminApi.listStorageCleanupRuns.mockReturnValue(historyResponse);

    component.setSection('storage');
    fixture.destroy();
    expect(diagnosticResponse.observed).toBe(false);
    expect(historyResponse.observed).toBe(false);
    expect(component.storageLoading()).toBe(false);
    expect(component.storageHistoryLoading()).toBe(false);
    diagnosticResponse.next(diagnostics());
    historyResponse.next(pageResult([cleanupRun()]));
    expect(component.storageDiagnostics()).toBeNull();
    expect(component.storageRuns()).toEqual([]);
  });

  it('cancels a preview on tab leave and refreshes its history on return', () => {
    const previewResponse = new Subject<StorageCleanupRun>();
    adminApi.previewStorageCleanup.mockReturnValue(previewResponse);
    component.setSection('storage');
    component.runStoragePreview();
    component.setSection('overview');
    expect(previewResponse.observed).toBe(false);

    previewResponse.next(cleanupRun());
    previewResponse.complete();
    expect(adminApi.listStorageCleanupRuns).toHaveBeenCalledTimes(1);
    expect(adminApi.getStorageDiagnostics).toHaveBeenCalledTimes(1);
    expect(component.storagePreview()).toBeNull();
    expect(component.storageAction()).toBeNull();

    component.setSection('storage');
    expect(adminApi.listStorageCleanupRuns).toHaveBeenCalledTimes(2);
    expect(adminApi.getStorageDiagnostics).toHaveBeenCalledTimes(2);
    expect(component.storageRuns()).toHaveLength(1);
    expect(adminApi.runStorageCleanup).not.toHaveBeenCalled();
  });

  it('clears loaded storage data when the session loses the Admin role', () => {
    component.setSection('storage');
    expect(component.storageRuns()).toHaveLength(1);
    sessionUser.set({ ...admin, roles: ['BUYER'] });
    fixture.detectChanges();

    expect(component.canUseStorageOperations()).toBe(false);
    expect(component.storageDiagnostics()).toBeNull();
    expect(component.storageRuns()).toEqual([]);
    expect(component.storageHistoryMeta().total).toBe(0);
    expect(component.storageHistoryError()).toBeNull();
  });

  it('rejects a late read immediately after leaving API mode, before change detection', () => {
    const diagnosticResponse = new Subject<StorageDiagnostics>();
    const historyResponse = new Subject<PageResult<StorageCleanupRun>>();
    adminApi.getStorageDiagnostics.mockReturnValue(diagnosticResponse);
    adminApi.listStorageCleanupRuns.mockReturnValue(historyResponse);

    component.setSection('storage');
    sessionMode.set('demo');
    diagnosticResponse.next(diagnostics());
    expect(component.storageDiagnostics()).toBeNull();
    expect(component.storageRuns()).toEqual([]);
    expect(component.storageLoading()).toBe(false);
    expect(component.storageHistoryLoading()).toBe(false);
    expect(diagnosticResponse.observed).toBe(false);
    expect(historyResponse.observed).toBe(false);
  });

  it('can recover a failed diagnostics read without losing successful history', () => {
    [throwError(() => new HttpErrorResponse({ status: 503 })), of(diagnostics())].forEach(
      (response) => adminApi.getStorageDiagnostics.mockReturnValueOnce(response),
    );
    component.setSection('storage');
    expect(component.storageLoading()).toBe(false);
    expect(component.storageHistoryLoading()).toBe(false);
    expect(component.storageError()).toContain('Status storage tidak dapat dimuat');
    expect(component.storageRuns()).toHaveLength(1);

    component.loadStorage();
    expect(component.storageError()).toBeNull();
    expect(component.storageDiagnostics()).not.toBeNull();
    expect(component.storageRuns()).toHaveLength(1);
    expect(component.storageMinimumAgeHours()).toBe(48);
  });

  it('keeps diagnostics available when cleanup history fails and recovers on refresh', () => {
    [
      throwError(() => new HttpErrorResponse({ status: 503 })),
      of(pageResult([cleanupRun()])),
    ].forEach((response) => adminApi.listStorageCleanupRuns.mockReturnValueOnce(response));

    component.setSection('storage');
    fixture.detectChanges();

    expect(component.storageDiagnostics()).not.toBeNull();
    expect(component.storageHistoryError()).toContain('Riwayat cleanup tidak dapat dimuat');
    expect(component.storageRuns()).toEqual([]);
    expect(fixture.nativeElement.textContent).toContain('Integritas penyimpanan');

    component.loadStorage();
    fixture.detectChanges();

    expect(component.storageHistoryError()).toBeNull();
    expect(component.storageRuns()).toHaveLength(1);
  });

  it('clears rows from another namespace when history refresh fails', () => {
    component.setSection('storage');
    expect(component.storageRuns()).toHaveLength(1);
    adminApi.listStorageCleanupRuns.mockReturnValue(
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
    expect(adminApi.listStorageCleanupRuns.mock.calls.at(-1)![0]).toEqual({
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

    expect(component.canRunStorageCleanup()).toBe(false);
    component.runStoragePreview();

    expect(adminApi.previewStorageCleanup).toHaveBeenCalledTimes(1);
    expect(adminApi.previewStorageCleanup).toHaveBeenCalledWith({
      namespace: 'LISTINGS',
      minimumAgeHours: 48,
      batchSize: 100,
    });
    expect(component.canRunStorageCleanup()).toBe(true);

    component.openCleanupConfirmation();
    expect(component.cleanupConfirmationOpen()).toBe(true);
    component.confirmStorageCleanup();

    expect(adminApi.runStorageCleanup).toHaveBeenCalledTimes(1);
    expect(adminApi.runStorageCleanup.mock.calls.at(-1)![0]).toEqual({
      namespace: 'LISTINGS',
      minimumAgeHours: 48,
      batchSize: 100,
    });
    expect(adminApi.runStorageCleanup.mock.calls.at(-1)![1]).toBeTruthy();
    expect(component.cleanupConfirmationOpen()).toBe(false);
    expect(component.storageNotice()).toContain('2 objek dihapus');
  });

  it('invalidates the cleanup permission when a previewed parameter changes', () => {
    component.setSection('storage');
    component.runStoragePreview();
    expect(component.canRunStorageCleanup()).toBe(true);

    component.updateStorageBatchSize({ target: { value: '25' } } as unknown as Event);

    expect(component.storagePreview()).toBeNull();
    expect(component.canRunStorageCleanup()).toBe(false);
  });

  it('cancels a pending preview when inputs change even if they later return to the same values', () => {
    component.setSection('storage');
    const oldPreview = new Subject<StorageCleanupRun>();
    [oldPreview, of(cleanupRun())].forEach((response) =>
      adminApi.previewStorageCleanup.mockReturnValueOnce(response),
    );
    component.runStoragePreview();
    component.runStoragePreview();
    expect(adminApi.previewStorageCleanup).toHaveBeenCalledTimes(1);

    component.updateStorageBatchSize({ target: { value: '25' } } as unknown as Event);
    component.updateStorageBatchSize({ target: { value: '100' } } as unknown as Event);
    expect(oldPreview.observed).toBe(false);
    oldPreview.next(cleanupRun());
    expect(component.storagePreview()).toBeNull();
    expect(component.canRunStorageCleanup()).toBe(false);
    expect(component.storageAction()).toBeNull();

    component.runStoragePreview();
    expect(component.canRunStorageCleanup()).toBe(true);
    expect(adminApi.runStorageCleanup).not.toHaveBeenCalled();
  });

  it('ignores errors from a canceled preview without overwriting a newer result', () => {
    component.setSection('storage');
    const oldPreview = new Subject<StorageCleanupRun>();
    [oldPreview, of(cleanupRun({ namespace: 'VERIFICATIONS', minimumAgeHours: 72 }))].forEach(
      (response) => adminApi.previewStorageCleanup.mockReturnValueOnce(response),
    );
    component.runStoragePreview();
    component.setStorageNamespace('VERIFICATIONS');
    component.runStoragePreview();
    oldPreview.error(new HttpErrorResponse({ status: 503 }));

    expect(component.storagePreview()?.namespace).toBe('VERIFICATIONS');
    expect(component.storagePreviewSignature()).toBe('VERIFICATIONS:72:100');
    expect(component.storageError()).toBeNull();
    expect(component.canRunStorageCleanup()).toBe(true);
  });

  for (const invalidPreview of [
    { namespace: 'VERIFICATIONS' as const },
    { minimumAgeHours: 72 },
    { status: 'FAILED' as const },
    { mode: 'DELETE' as const },
  ]) {
    it(`rejects a preview with an incompatible response: ${JSON.stringify(invalidPreview)}`, () => {
      component.setSection('storage');
      adminApi.previewStorageCleanup.mockReturnValue(of(cleanupRun(invalidPreview)));
      component.runStoragePreview();

      expect(component.storagePreview()).toBeNull();
      expect(component.canRunStorageCleanup()).toBe(false);
      expect(component.storageAction()).toBeNull();
      expect(component.storageError()).toContain('Hasil pratinjau tidak sesuai');
      component.openCleanupConfirmation();
      component.confirmStorageCleanup();
      expect(adminApi.runStorageCleanup).not.toHaveBeenCalled();
    });
  }

  it('does not accept a preview response after access is revoked before change detection', () => {
    component.setSection('storage');
    const response = new Subject<StorageCleanupRun>();
    adminApi.previewStorageCleanup.mockReturnValue(response);
    component.runStoragePreview();
    sessionUser.set({ ...admin, roles: ['BUYER'] });
    response.next(cleanupRun());

    expect(response.observed).toBe(false);
    expect(component.storagePreview()).toBeNull();
    expect(component.storageAction()).toBeNull();
    expect(component.canRunStorageCleanup()).toBe(false);
    expect(component.storageNotice()).toBeNull();
  });

  it('cannot reuse an approved preview after the active Admin account changes', () => {
    component.setSection('storage');
    component.runStoragePreview();
    component.openCleanupConfirmation();
    sessionUser.set({ ...admin, id: 'admin-other' });

    expect(component.canRunStorageCleanup()).toBe(false);
    component.confirmStorageCleanup();
    expect(adminApi.runStorageCleanup).not.toHaveBeenCalled();
    fixture.detectChanges();
    expect(component.storagePreview()).toBeNull();
    expect(component.cleanupConfirmationOpen()).toBe(false);
  });

  it('cancels pending preview subscriptions when the page is destroyed', () => {
    component.setSection('storage');
    const response = new Subject<StorageCleanupRun>();
    adminApi.previewStorageCleanup.mockReturnValue(response);
    component.runStoragePreview();
    fixture.destroy();
    response.next(cleanupRun());

    expect(response.observed).toBe(false);
    expect(component.storagePreview()).toBeNull();
    expect(component.storageAction()).toBeNull();
    expect(component.canRunStorageCleanup()).toBe(false);
  });

  it('requires an open confirmation before issuing a cleanup request', () => {
    component.setSection('storage');
    component.runStoragePreview();
    component.confirmStorageCleanup();
    expect(adminApi.runStorageCleanup).not.toHaveBeenCalled();
    expect(component.storageAction()).toBeNull();
  });

  it('keeps a running cleanup bound to its original inputs and blocks duplicate commands', () => {
    component.setSection('storage');
    const response = new Subject<StorageCleanupRun>();
    adminApi.runStorageCleanup.mockReturnValue(response);
    component.runStoragePreview();
    component.openCleanupConfirmation();
    component.confirmStorageCleanup();
    component.confirmStorageCleanup();
    component.runStoragePreview();
    component.updateStorageMinimumAge({ target: { value: '72' } } as unknown as Event);
    component.updateStorageBatchSize({ target: { value: '25' } } as unknown as Event);
    component.setStorageNamespace('VERIFICATIONS');

    expect(adminApi.runStorageCleanup).toHaveBeenCalledTimes(1);
    expect(adminApi.previewStorageCleanup).toHaveBeenCalledTimes(1);
    expect(component.selectedStorageNamespace()).toBe('LISTINGS');
    expect(component.storageMinimumAgeHours()).toBe(48);
    expect(component.storageBatchSize()).toBe(100);
    expect(component.storageAction()).toBe('cleanup');
    expect(component.cleanupConfirmationOpen()).toBe(true);
    response.next(cleanupRun({ mode: 'DELETE' }));
    response.complete();
    expect(component.storageAction()).toBeNull();
  });

  it('allows an in-flight cleanup to finish across tabs without automatically submitting it again', () => {
    component.setSection('storage');
    const response = new Subject<StorageCleanupRun>();
    adminApi.runStorageCleanup.mockReturnValue(response);
    component.runStoragePreview();
    component.openCleanupConfirmation();
    component.confirmStorageCleanup();
    component.setSection('overview');

    expect(response.observed).toBe(true);
    response.next(cleanupRun({ mode: 'DELETE' }));
    response.complete();
    expect(component.storagePreview()).toBeNull();
    expect(component.storageAction()).toBeNull();
    component.setSection('storage');
    expect(adminApi.getStorageDiagnostics).toHaveBeenCalledTimes(2);
    expect(adminApi.runStorageCleanup).toHaveBeenCalledTimes(1);
  });

  it('does not apply a cleanup response from a previous Admin account', () => {
    component.setSection('storage');
    const response = new Subject<StorageCleanupRun>();
    adminApi.runStorageCleanup.mockReturnValue(response);
    component.runStoragePreview();
    component.openCleanupConfirmation();
    component.confirmStorageCleanup();
    sessionUser.set({ ...admin, id: 'admin-other' });
    response.next(cleanupRun({ mode: 'DELETE' }));
    response.complete();

    expect(component.storageNotice()).toBeNull();
    expect(component.storagePreview()).toBeNull();
    expect(component.storageAction()).toBeNull();
    expect(adminApi.getStorageDiagnostics).toHaveBeenCalledTimes(1);
  });

  it('unsubscribes cleanup on page destruction without implying server rollback or retry', () => {
    component.setSection('storage');
    const response = new Subject<StorageCleanupRun>();
    adminApi.runStorageCleanup.mockReturnValue(response);
    component.runStoragePreview();
    component.openCleanupConfirmation();
    component.confirmStorageCleanup();
    fixture.destroy();
    response.next(cleanupRun({ mode: 'DELETE' }));

    expect(response.observed).toBe(false);
    expect(component.storageNotice()).toBeNull();
    expect(component.storagePreview()).toBeNull();
    expect(component.storageAction()).toBeNull();
    expect(adminApi.runStorageCleanup).toHaveBeenCalledTimes(1);
    expect(adminApi.getStorageDiagnostics).toHaveBeenCalledTimes(1);
  });

  it('preserves retry identity through a new preview, but not for a different cleanup payload', () => {
    component.setSection('storage');
    [
      throwError(() => new HttpErrorResponse({ status: 0 })),
      throwError(() => new HttpErrorResponse({ status: 0 })),
      of(cleanupRun({ mode: 'DELETE', batchSize: 25 })),
    ].forEach((response) => adminApi.runStorageCleanup.mockReturnValueOnce(response));
    component.runStoragePreview();
    component.openCleanupConfirmation();
    component.confirmStorageCleanup();
    const firstKey = adminApi.runStorageCleanup.mock.calls[0]![1];

    component.runStoragePreview();
    component.openCleanupConfirmation();
    component.confirmStorageCleanup();
    expect(adminApi.runStorageCleanup.mock.calls[1]![1]).toBe(firstKey);
    expect(adminApi.runStorageCleanup.mock.calls[1]![0]).toEqual(
      adminApi.runStorageCleanup.mock.calls[0]![0],
    );

    component.updateStorageBatchSize({ target: { value: '25' } } as unknown as Event);
    component.runStoragePreview();
    component.openCleanupConfirmation();
    component.confirmStorageCleanup();
    expect(adminApi.runStorageCleanup.mock.calls[2]![1]).not.toBe(firstKey);
    expect(adminApi.runStorageCleanup.mock.calls[2]![0].batchSize).toBe(25);
  });

  it('invalidates an earlier preview when a repeated dry-run fails', () => {
    component.setSection('storage');
    component.runStoragePreview();
    expect(component.canRunStorageCleanup()).toBe(true);
    adminApi.previewStorageCleanup.mockReturnValue(
      throwError(() => new HttpErrorResponse({ status: 503 })),
    );

    component.runStoragePreview();

    expect(component.storagePreview()).toBeNull();
    expect(component.canRunStorageCleanup()).toBe(false);
    expect(component.storageError()).toContain('Pratinjau cleanup tidak dapat dijalankan');
  });

  it('reuses the cleanup idempotency key when an uncertain network failure is retried', () => {
    const completed = cleanupRun({
      mode: 'DELETE',
      result: { ...cleanupRun().result!, attempted: 2, deleted: 2 },
    });
    [throwError(() => new HttpErrorResponse({ status: 0 })), of(completed)].forEach((response) =>
      adminApi.runStorageCleanup.mockReturnValueOnce(response),
    );
    component.setSection('storage');
    component.runStoragePreview();
    component.openCleanupConfirmation();
    component.confirmStorageCleanup();
    const firstKey = adminApi.runStorageCleanup.mock.calls[0]![1];

    expect(component.cleanupConfirmationOpen()).toBe(false);
    expect(component.storageError()).toContain('Backend tidak dapat dijangkau');

    component.openCleanupConfirmation();
    component.confirmStorageCleanup();
    const retryKey = adminApi.runStorageCleanup.mock.calls[1]![1];

    expect(retryKey).toBe(firstKey);
    expect(component.storageNotice()).toContain('2 objek dihapus');
  });

  it('reports a partially successful cleanup without leaving an active preview', () => {
    adminApi.runStorageCleanup.mockReturnValue(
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
    expect(component.canRunStorageCleanup()).toBe(false);
  });

  it('loads and filters the audit trail only when Activity is opened', () => {
    expect(adminApi.listAuditLogs).not.toHaveBeenCalled();

    component.setSection('activity');
    fixture.detectChanges();

    expect(adminApi.listAuditLogs).toHaveBeenCalledTimes(1);
    expect(adminApi.listAuditLogs).toHaveBeenCalledWith({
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

    expect(adminApi.listAuditLogs.mock.calls.at(-1)![0]).toEqual({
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
    adminApi.listOrders.mockClear();
    adminApi.listRentals.mockClear();
    component.marketStatusFilter.set('CONFIRMED');
    component.updateMarketSearchInput({
      target: { value: '  Buyer Operasional  ' },
    } as unknown as Event);

    component.applyMarketFilters();

    expect(adminApi.listOrders).toHaveBeenCalledTimes(1);
    expect(adminApi.listOrders).toHaveBeenCalledWith({
      status: 'CONFIRMED',
      search: 'Buyer Operasional',
      page: 1,
      limit: 10,
    });
    expect(adminApi.listRentals).toHaveBeenCalledTimes(1);
    expect(adminApi.listRentals).toHaveBeenCalledWith({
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
    adminApi.listOrders.mockClear();
    adminApi.listRentals.mockClear();
    component.orderMeta.set({ page: 1, limit: 10, total: 24, totalPages: 3 });
    component.rentalMeta.set({ page: 1, limit: 10, total: 4, totalPages: 1 });

    component.nextOrderPage();

    expect(adminApi.listOrders).toHaveBeenCalledTimes(1);
    expect(adminApi.listOrders).toHaveBeenCalledWith({
      status: undefined,
      search: undefined,
      page: 2,
      limit: 10,
    });
    expect(adminApi.listRentals).toHaveBeenCalledTimes(1);
    expect(adminApi.listRentals).toHaveBeenCalledWith({
      status: undefined,
      search: undefined,
      page: 1,
      limit: 10,
    });
  });

  it('returns to the last valid Market page when a filtered page becomes empty', () => {
    adminApi.listOrders.mockClear();
    adminApi.listRentals.mockClear();
    [
      of({ items: [], meta: { page: 2, limit: 10, total: 9, totalPages: 1 } }),
      of({ items: [], meta: { page: 1, limit: 10, total: 9, totalPages: 1 } }),
    ].forEach((response) => adminApi.listOrders.mockReturnValueOnce(response));
    component.orderMeta.set({ page: 2, limit: 10, total: 11, totalPages: 2 });

    component.loadMarket();

    expect(adminApi.listOrders).toHaveBeenCalledTimes(2);
    expect(adminApi.listOrders.mock.calls.at(-1)![0]?.page).toBe(1);
    expect(component.orderMeta().page).toBe(1);
  });

  it('keeps a Market loading failure separate from the general operations error', () => {
    adminApi.listOrders.mockReturnValue(throwError(() => new HttpErrorResponse({ status: 503 })));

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
    expect(fixture.nativeElement.querySelector('.finance-simulation-notice')).toBeNull();
    expect(fixture.nativeElement.textContent).toContain('Bukti SIM-2026-0001');
    expect(fixture.nativeElement.textContent).toContain('Top up saldo demo');
  });

  it('loads eligible pending targets when the finance workspace opens', () => {
    adminApi.listOrders.mockReturnValue(of(pageResult([pendingOrder])));

    component.settlementLoaded.set(false);
    component.setSection('finance');
    fixture.detectChanges();

    expect(marketplaceApi.getConfig).toHaveBeenCalled();
    expect(adminApi.listOrders).toHaveBeenCalledWith({
      status: 'PENDING_PAYMENT',
      page: 1,
      limit: 100,
    });
    expect(component.markAsPaidEnabled()).toBe(true);
    expect(component.settlementTargets()).toHaveLength(1);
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
    expect(adminApi.markPaymentAsPaid.mock.calls.at(-1)!.slice(0, 3)).toEqual([
      'AUCTION_ORDER',
      pendingOrder.id,
      'Pembayaran simulasi telah diperiksa oleh Admin.',
    ]);
    expect(adminApi.markPaymentAsPaid.mock.calls.at(-1)![3]).toBeTruthy();
    expect(component.selectedSettlement()).toBeNull();
  });

  it('does not offer mark-as-paid while wallet mode is active', () => {
    component.marketplaceConfig.set({ ...markAsPaidConfig, paymentSimulationMode: 'WALLET' });
    component.settlementOrders.set([pendingOrder]);
    component.settlementLoaded.set(true);
    component.setSection('finance');
    fixture.detectChanges();

    const target = component.settlementTargets()[0];
    expect(component.canMarkSettlementPaid(target)).toBe(false);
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

    expect(adminApi.cancelOrder).toHaveBeenCalledTimes(1);
    expect(adminApi.cancelOrder).toHaveBeenCalledWith(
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

    expect(adminApi.completeOrder).toHaveBeenCalledTimes(1);
    expect(adminApi.completeOrder).toHaveBeenCalledWith(
      confirmedOrder.id,
      'Pemenuhan telah diperiksa dan sesuai dengan pesanan.',
    );
  });

  it('loads the latest audit detail before presenting its metadata', () => {
    component.setSection('activity');
    component.openAuditDetail(auditLog());

    expect(adminApi.getAuditLog).toHaveBeenCalledTimes(1);
    expect(adminApi.getAuditLog).toHaveBeenCalledWith('audit-log-1');
    expect(component.selectedAuditLog()?.metadata?.['requestId']).toBe('request-1');
    expect(component.auditDetailLoading()).toBe(false);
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

  it('preserves summary totals separately from visible rows and demo fallback data', () => {
    component.orders.set([pendingOrder]);
    component.rentals.set([demoRental]);
    expect(component.marketAllCount()).toBe(12);
    expect(component.marketPendingPaymentCount()).toBe(11);
    expect(component.marketConfirmedCount()).toBe(1);
    component.orderMeta.set({ page: 1, limit: 10, total: 25, totalPages: 3 });
    component.rentalMeta.set({ page: 1, limit: 10, total: 16, totalPages: 2 });
    component.dashboardSummary.set(null);
    const store = TestBed.inject(WorkspaceStoreService);
    store.orders.set([
      pendingOrder,
      { ...pendingOrder, id: 'cancelled-demo', status: 'CANCELLED' },
    ]);
    store.rentals.set([demoRental]);
    expect(component.marketAllCount()).toBe(41);
    expect(component.marketPendingPaymentCount()).toBe(1);
    expect(component.marketConfirmedCount()).toBe(1);
    expect(component.pendingFulfillment()).toBe(2);
  });

  it('preserves demo search ordering and independent page clamping', () => {
    sessionMode.set('demo');
    const store = TestBed.inject(WorkspaceStoreService);
    const orders = Array.from({ length: 12 }, (_, index) => ({
      ...pendingOrder,
      id: `demo-${index}`,
      status: 'CONFIRMED' as const,
      notes: 'Gudang Timur',
    }));
    store.orders.set([
      ...orders,
      { ...pendingOrder, id: 'excluded', status: 'CANCELLED', notes: 'Gudang Timur' },
    ]);
    store.rentals.set([demoRental, { ...demoRental, id: 'unmatched', notes: 'Lokasi lain' }]);
    component.marketSearch.set('GUDANG TIMUR');
    component.marketStatusFilter.set('CONFIRMED');
    component.orderMeta.update((meta) => ({ ...meta, page: 2 }));
    component.rentalMeta.update((meta) => ({ ...meta, page: 5 }));
    component.loadMarket();
    expect(component.orders().map((order) => order.id)).toEqual(['demo-10', 'demo-11']);
    expect(component.orderMeta()).toEqual({ page: 2, limit: 10, total: 12, totalPages: 2 });
    expect(component.rentals()).toEqual([demoRental]);
    expect(component.rentalMeta()).toEqual({ page: 1, limit: 10, total: 1, totalPages: 1 });
    expect(store.orders()).toHaveLength(13);
  });

  it('preserves normalized audit filters and local calendar day boundaries', () => {
    component.auditActionFilter.set('  order_complete  ');
    component.auditActorIdFilter.set(' actor-1 ');
    component.auditEntityTypeFilter.set(' ORDER ');
    component.auditEntityIdFilter.set(' order-1 ');
    component.auditFromDate.set('2026-10-10');
    component.auditToDate.set('2026-10-12');
    component.loadAuditLogs();
    const end = new Date('2026-10-12T00:00:00');
    end.setHours(23, 59, 59, 999);
    expect(adminApi.listAuditLogs.mock.calls.at(-1)![0]).toEqual({
      action: 'ORDER_COMPLETE',
      actorId: 'actor-1',
      entityType: 'ORDER',
      entityId: 'order-1',
      from: new Date('2026-10-10T00:00:00').toISOString(),
      to: end.toISOString(),
      page: 1,
      limit: 20,
    });
    expect(component.auditActivityTitle('ORDER_COMPLETE_REPLAYED')).toBe(
      'Pesanan ditandai selesai (diproses ulang)',
    );
    expect(component.auditCodeLabel('CUSTOM__EVENT')).toBe('Custom Event');
    expect(component.auditRoleLabel('VENDOR')).toBe('Seller');
    expect(
      component.auditMetadataValue(auditLog({ metadata: { retry: 0, checked: false } }), 'retry'),
    ).toBe('0');
    expect(
      component.auditMetadataValue(auditLog({ metadata: { checked: false } }), 'checked'),
    ).toBe('false');
  });
});
