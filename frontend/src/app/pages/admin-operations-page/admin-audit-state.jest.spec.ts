import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Subject } from 'rxjs';
import { AdminApiService } from '../../core/admin-api.service';
import { AuditLog, PageResult } from '../../core/models';
import { SessionService } from '../../core/session.service';
import { AdminAuditState } from './admin-audit-state';

const entry = (id: string): AuditLog => ({
  id,
  actorId: 'admin',
  actorRole: 'ADMIN',
  action: 'ORDER_COMPLETE',
  entityType: 'ORDER',
  entityId: 'order',
  statusCode: 200,
  ipAddress: null,
  userAgent: null,
  metadata: {},
  createdAt: '2026-12-01T00:00:00Z',
});
const result = (id: string): PageResult<AuditLog> => ({
  items: [entry(id)],
  meta: { page: 1, limit: 20, total: 1, totalPages: 1 },
});

describe('AdminAuditState request ownership', () => {
  let state: AdminAuditState;
  const user = signal({ id: 'admin', roles: ['ADMIN'] });
  const api = {
    listAuditLogs: jest.fn<AdminApiService['listAuditLogs']>(),
    getAuditLog: jest.fn<AdminApiService['getAuditLog']>(),
  };

  beforeEach(() => {
    jest.clearAllMocks();
    user.set({ id: 'admin', roles: ['ADMIN'] });
    TestBed.configureTestingModule({
      providers: [
        AdminAuditState,
        { provide: AdminApiService, useValue: api },
        { provide: SessionService, useValue: { user } },
      ],
    });
    state = TestBed.inject(AdminAuditState);
  });

  it('does not let an old list replace a newer search', () => {
    const first = new Subject<PageResult<AuditLog>>();
    const second = new Subject<PageResult<AuditLog>>();
    api.listAuditLogs.mockReturnValueOnce(first).mockReturnValueOnce(second);
    state.loadAuditLogs();
    state.loadAuditLogs();
    second.next(result('new'));
    first.next(result('old'));
    expect(state.auditLogs()[0].id).toBe('new');
    expect(state.auditLoading()).toBe(false);
  });

  it('ignores detail responses for a previously selected row', () => {
    const first = new Subject<AuditLog>();
    const second = new Subject<AuditLog>();
    api.getAuditLog.mockReturnValueOnce(first).mockReturnValueOnce(second);
    state.openAuditDetail(entry('old'));
    state.openAuditDetail(entry('new'));
    first.next(entry('old'));
    expect(state.selectedAuditLog()?.id).toBe('new');
    second.next(entry('new'));
    expect(state.auditDetailLoading()).toBe(false);
  });

  it('allows closing while loading and never reopens from a late response', () => {
    const request = new Subject<AuditLog>();
    api.getAuditLog.mockReturnValue(request);
    state.openAuditDetail(entry('old'));
    state.closeAuditDetail();
    request.next(entry('old'));
    expect(state.selectedAuditLog()).toBeNull();
    expect(state.auditDetailLoading()).toBe(false);
  });

  it('does not apply a response after the active account changes', () => {
    const request = new Subject<PageResult<AuditLog>>();
    api.listAuditLogs.mockReturnValue(request);
    state.loadAuditLogs();
    user.set({ id: 'another-admin', roles: ['ADMIN'] });
    request.next(result('private-old-account'));
    expect(state.auditLogs()).toEqual([]);
  });

  it('unsubscribes outstanding requests when the feature is destroyed', () => {
    const request = new Subject<PageResult<AuditLog>>();
    api.listAuditLogs.mockReturnValue(request);
    state.loadAuditLogs();
    TestBed.resetTestingModule();
    request.next(result('late'));
    expect(state.auditLogs()).toEqual([]);
  });
});
