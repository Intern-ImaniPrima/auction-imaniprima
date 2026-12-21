import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import { collectPages } from './pagination';

import {
  AdminDashboardSummary,
  Asset,
  AssetStatus,
  AuditLog,
  AuditLogListOptions,
  Auction,
  Bid,
  Notification,
  Order,
  OrderStatus,
  OrderType,
  PageResult,
  Payment,
  PaymentTargetType,
  RentalOrder,
  RentalOrderStatus,
  ServiceRequest,
  StorageCleanupHistoryOptions,
  StorageCleanupRequest,
  StorageCleanupRun,
  StorageDiagnostics,
  VerificationRequest,
  VerificationRequestStatus,
  WalletTransaction,
} from './models';
import { ApiClientService } from './api-client.service';

@Injectable({
  providedIn: 'root',
})
export class AdminApiService {
  private readonly api = inject(ApiClientService);

  listAssets(
    options: {
      status?: AssetStatus;
      q?: string;
      page?: number;
      limit?: number;
    } = {},
  ): Observable<PageResult<Asset>> {
    const query = new URLSearchParams();
    query.set('limit', String(options.limit ?? 50));
    if (options.q?.trim()) query.set('q', options.q.trim());

    if (options.status) {
      query.set('status', options.status);
    }

    if (options.page) {
      query.set('page', String(options.page));
    }

    return this.api.get<PageResult<Asset>>(`/assets?${query.toString()}`);
  }

  /**
   * Every listing, following all pages of 100 (the API maximum). The review queues count statuses
   * in the browser, so a single page would undercount once there are over 100 records.
   */
  listAllAssets(status?: AssetStatus): Observable<Asset[]> {
    return collectPages((page) => this.listAssets({ status, limit: 100, page }));
  }

  /** Every verification request; see listAllAssets. */
  listAllVerifications(status?: VerificationRequestStatus): Observable<VerificationRequest[]> {
    return collectPages((page) => this.listVerifications({ status, limit: 100, page }));
  }

  listAuctions(): Observable<PageResult<Auction>> {
    return this.api.get<PageResult<Auction>>('/auctions?limit=50');
  }

  listBids(): Observable<PageResult<Bid>> {
    return this.api.get<PageResult<Bid>>('/bids?limit=50');
  }

  listOrders(
    options: {
      status?: OrderStatus;
      orderType?: OrderType;
      search?: string;
      page?: number;
      limit?: number;
    } = {},
  ): Observable<PageResult<Order>> {
    const query = new URLSearchParams();
    query.set('limit', String(options.limit ?? 50));

    if (options.status) {
      query.set('status', options.status);
    }

    if (options.orderType) {
      query.set('orderType', options.orderType);
    }

    if (options.search?.trim()) {
      query.set('search', options.search.trim());
    }

    if (options.page) {
      query.set('page', String(options.page));
    }

    return this.api.get<PageResult<Order>>(`/orders?${query.toString()}`);
  }

  listRentals(
    options: {
      status?: RentalOrderStatus;
      search?: string;
      page?: number;
      limit?: number;
    } = {},
  ): Observable<PageResult<RentalOrder>> {
    const query = new URLSearchParams();
    query.set('limit', String(options.limit ?? 50));

    if (options.status) {
      query.set('status', options.status);
    }

    if (options.search?.trim()) {
      query.set('search', options.search.trim());
    }

    if (options.page) {
      query.set('page', String(options.page));
    }

    return this.api.get<PageResult<RentalOrder>>(`/rentals?${query.toString()}`);
  }

  listPayments(): Observable<PageResult<Payment>> {
    return this.api.get<PageResult<Payment>>('/payments?limit=50');
  }

  markPaymentAsPaid(
    targetType: PaymentTargetType,
    targetId: string,
    note?: string,
    idempotencyKey: string = crypto.randomUUID(),
  ): Observable<Payment> {
    return this.api.post<Payment>(
      '/payments/mark-as-paid',
      {
        targetType,
        targetId,
        ...(note ? { note } : {}),
      },
      { idempotencyKey },
    );
  }

  listServiceRequests(): Observable<PageResult<ServiceRequest>> {
    return this.api.get<PageResult<ServiceRequest>>('/service-requests?limit=50');
  }

  listVerifications(
    options: {
      status?: VerificationRequestStatus;
      q?: string;
      page?: number;
      limit?: number;
    } = {},
  ): Observable<PageResult<VerificationRequest>> {
    const query = new URLSearchParams();
    query.set('limit', String(options.limit ?? 50));
    if (options.q?.trim()) query.set('q', options.q.trim());

    if (options.status) {
      query.set('status', options.status);
    }

    if (options.page) {
      query.set('page', String(options.page));
    }

    return this.api.get<PageResult<VerificationRequest>>(`/verifications?${query.toString()}`);
  }

  downloadVerificationDocument(id: string, attachmentId?: string): Observable<Blob> {
    const documentPath = attachmentId ? `documents/${attachmentId}` : 'document';
    return this.api.getBlob(`/verifications/${id}/${documentPath}`);
  }

  listWalletTransactions(): Observable<PageResult<WalletTransaction>> {
    return this.api.get<PageResult<WalletTransaction>>('/wallet/transactions/all?limit=50');
  }

  listNotifications(): Observable<PageResult<Notification>> {
    return this.api.get<PageResult<Notification>>('/notifications?limit=50');
  }

  getDashboardSummary(): Observable<AdminDashboardSummary> {
    return this.api.get<AdminDashboardSummary>('/admin/dashboard/summary');
  }

  listAuditLogs(options: AuditLogListOptions = {}): Observable<PageResult<AuditLog>> {
    const query = new URLSearchParams();

    if (options.action) {
      query.set('action', options.action);
    }

    if (options.actorId) {
      query.set('actorId', options.actorId);
    }

    if (options.entityType) {
      query.set('entityType', options.entityType);
    }

    if (options.entityId) {
      query.set('entityId', options.entityId);
    }

    if (options.from) {
      query.set('from', options.from);
    }

    if (options.to) {
      query.set('to', options.to);
    }

    query.set('page', String(options.page ?? 1));
    query.set('limit', String(options.limit ?? 20));

    return this.api.get<PageResult<AuditLog>>(`/audit-logs?${query.toString()}`);
  }

  getAuditLog(id: string): Observable<AuditLog> {
    return this.api.get<AuditLog>(`/audit-logs/${id}`);
  }

  getStorageDiagnostics(): Observable<StorageDiagnostics> {
    return this.api.get<StorageDiagnostics>('/admin/dashboard/operations/storage');
  }

  listStorageCleanupRuns(
    options: StorageCleanupHistoryOptions = {},
  ): Observable<PageResult<StorageCleanupRun>> {
    const query = new URLSearchParams();

    if (options.namespace) {
      query.set('namespace', options.namespace);
    }

    if (options.mode) {
      query.set('mode', options.mode);
    }

    if (options.trigger) {
      query.set('trigger', options.trigger);
    }

    if (options.status) {
      query.set('status', options.status);
    }

    query.set('page', String(options.page ?? 1));
    query.set('limit', String(options.limit ?? 20));

    return this.api.get<PageResult<StorageCleanupRun>>(
      `/admin/dashboard/operations/storage/cleanup-runs?${query.toString()}`,
    );
  }

  previewStorageCleanup(request: StorageCleanupRequest): Observable<StorageCleanupRun> {
    return this.api.post<StorageCleanupRun>(
      '/admin/dashboard/operations/storage/cleanup/dry-run',
      request,
    );
  }

  runStorageCleanup(
    request: StorageCleanupRequest,
    idempotencyKey: string,
  ): Observable<StorageCleanupRun> {
    return this.api.post<StorageCleanupRun>(
      '/admin/dashboard/operations/storage/cleanup',
      request,
      { idempotencyKey },
    );
  }

  reviewVerification(
    id: string,
    decision: 'APPROVE' | 'REJECT',
    reviewNote?: string,
  ): Observable<VerificationRequest> {
    return this.api.patch<VerificationRequest>(`/verifications/${id}/review`, {
      decision,
      reviewNote,
    });
  }

  reviewAsset(id: string, decision: 'APPROVE' | 'REJECT', reviewNote?: string): Observable<Asset> {
    return this.api.patch<Asset>(`/assets/${id}/review`, {
      decision,
      reviewNote,
    });
  }

  closeAuction(id: string): Observable<Auction> {
    return this.api.patch<Auction>(`/auctions/${id}/close`);
  }

  cancelOrder(id: string, reason?: string): Observable<Order> {
    return reason
      ? this.api.patch<Order>(`/orders/${id}/cancel`, { reason })
      : this.api.patch<Order>(`/orders/${id}/cancel`);
  }

  completeOrder(id: string, completionNote: string): Observable<Order> {
    return this.api.patch<Order>(`/orders/${id}/complete`, { completionNote });
  }

  cancelRental(id: string, reason?: string): Observable<RentalOrder> {
    return reason
      ? this.api.patch<RentalOrder>(`/rentals/${id}/cancel`, { reason })
      : this.api.patch<RentalOrder>(`/rentals/${id}/cancel`);
  }

  completeRental(id: string, completionNote: string): Observable<RentalOrder> {
    return this.api.patch<RentalOrder>(`/rentals/${id}/complete`, { completionNote });
  }
}
