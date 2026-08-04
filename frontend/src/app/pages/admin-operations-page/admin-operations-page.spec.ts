import { signal } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { of, throwError } from 'rxjs';

import { AdminApiService } from '../../core/admin-api.service';
import { PageResult, StorageCleanupRun, StorageDiagnostics, User } from '../../core/models';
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

function namespaceDiagnostics(namespace: 'listings' | 'verifications') {
  return {
    namespace,
    minimumOrphanAgeHours: namespace === 'listings' ? 48 : 72,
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
      storedObjects: 12,
      storedBytes: 8192,
      managedReferences: 8,
      externalReferences: 0,
      invalidReferences: 0,
      missingReferences: 0,
      orphanObjects: 4,
      eligibleOrphanObjects: 4,
    },
    namespaces: {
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
      'listOrders',
      'listRentals',
      'listPayments',
      'listServiceRequests',
      'listVerifications',
      'listWalletTransactions',
      'listNotifications',
      'getStorageDiagnostics',
      'listStorageCleanupRuns',
      'previewStorageCleanup',
      'runStorageCleanup',
    ]);
    adminApi.listAssets.and.returnValue(of(emptyPage));
    adminApi.listAuctions.and.returnValue(of(emptyPage));
    adminApi.listBids.and.returnValue(of(emptyPage));
    adminApi.listOrders.and.returnValue(of(emptyPage));
    adminApi.listRentals.and.returnValue(of(emptyPage));
    adminApi.listPayments.and.returnValue(of(emptyPage));
    adminApi.listServiceRequests.and.returnValue(of(emptyPage));
    adminApi.listVerifications.and.returnValue(of(emptyPage));
    adminApi.listWalletTransactions.and.returnValue(of(emptyPage));
    adminApi.listNotifications.and.returnValue(of(emptyPage));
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
    expect(fixture.nativeElement.textContent).toContain('Temuan integritas');
    expect(fixture.nativeElement.textContent).toContain('Media listing');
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
});
