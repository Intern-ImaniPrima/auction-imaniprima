import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';

import {
  Asset,
  AssetStatus,
  Auction,
  Bid,
  Notification,
  Order,
  PageResult,
  Payment,
  RentalOrder,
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
      page?: number;
      limit?: number;
    } = {},
  ): Observable<PageResult<Asset>> {
    const query = new URLSearchParams();
    query.set('limit', String(options.limit ?? 50));

    if (options.status) {
      query.set('status', options.status);
    }

    if (options.page) {
      query.set('page', String(options.page));
    }

    return this.api.get<PageResult<Asset>>(`/assets?${query.toString()}`);
  }

  listAuctions(): Observable<PageResult<Auction>> {
    return this.api.get<PageResult<Auction>>('/auctions?limit=50');
  }

  listBids(): Observable<PageResult<Bid>> {
    return this.api.get<PageResult<Bid>>('/bids?limit=50');
  }

  listOrders(): Observable<PageResult<Order>> {
    return this.api.get<PageResult<Order>>('/orders?limit=50');
  }

  listRentals(): Observable<PageResult<RentalOrder>> {
    return this.api.get<PageResult<RentalOrder>>('/rentals?limit=50');
  }

  listPayments(): Observable<PageResult<Payment>> {
    return this.api.get<PageResult<Payment>>('/payments?limit=50');
  }

  listServiceRequests(): Observable<PageResult<ServiceRequest>> {
    return this.api.get<PageResult<ServiceRequest>>('/service-requests?limit=50');
  }

  listVerifications(
    options: {
      status?: VerificationRequestStatus;
      page?: number;
      limit?: number;
    } = {},
  ): Observable<PageResult<VerificationRequest>> {
    const query = new URLSearchParams();
    query.set('limit', String(options.limit ?? 50));

    if (options.status) {
      query.set('status', options.status);
    }

    if (options.page) {
      query.set('page', String(options.page));
    }

    return this.api.get<PageResult<VerificationRequest>>(`/verifications?${query.toString()}`);
  }

  downloadVerificationDocument(id: string): Observable<Blob> {
    return this.api.getBlob(`/verifications/${id}/document`);
  }

  listWalletTransactions(): Observable<PageResult<WalletTransaction>> {
    return this.api.get<PageResult<WalletTransaction>>('/wallet/transactions/all?limit=50');
  }

  listNotifications(): Observable<PageResult<Notification>> {
    return this.api.get<PageResult<Notification>>('/notifications?limit=50');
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

  cancelOrder(id: string, reason: string): Observable<Order> {
    return this.api.patch<Order>(`/orders/${id}/cancel`, { reason });
  }

  completeOrder(id: string, completionNote: string): Observable<Order> {
    return this.api.patch<Order>(`/orders/${id}/complete`, { completionNote });
  }

  cancelRental(id: string, reason: string): Observable<RentalOrder> {
    return this.api.patch<RentalOrder>(`/rentals/${id}/cancel`, { reason });
  }

  completeRental(id: string, completionNote: string): Observable<RentalOrder> {
    return this.api.patch<RentalOrder>(`/rentals/${id}/complete`, { completionNote });
  }
}
