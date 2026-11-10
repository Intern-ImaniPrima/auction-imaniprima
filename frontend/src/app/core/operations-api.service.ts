import { Injectable, inject } from '@angular/core';
import { Observable, tap } from 'rxjs';

import { FulfillmentEvidence, Order, OrderChangeRequest, PageResult, RentalOrder } from './models';
import { ApiClientService } from './api-client.service';
import { FinanceApiService } from './finance-api.service';

export type OrderWorkspaceStatus =
  'ALL' | 'ACTION_REQUIRED' | 'IN_PROGRESS' | 'COMPLETED' | 'CANCELLED';
export type OrderWorkspaceKind = 'ALL' | 'AUCTION' | 'RENTAL';
export type OrderWorkspaceSort = 'PRIORITY' | 'NEWEST' | 'SERVICE_ASC' | 'AMOUNT_DESC';

export interface OrderWorkspaceFilters {
  query?: string;
  statusGroup?: OrderWorkspaceStatus;
  kind?: OrderWorkspaceKind;
  sort?: OrderWorkspaceSort;
  page?: number;
  limit?: number;
}

export type OrderWorkspaceItem =
  | { kind: 'AUCTION'; order: Order; rental?: never }
  | { kind: 'RENTAL'; rental: RentalOrder; order?: never };

export interface OrderWorkspaceFacets {
  all: number;
  actionRequired: number;
  inProgress: number;
  completed: number;
  cancelled: number;
}

export interface OrderWorkspacePage extends PageResult<OrderWorkspaceItem> {
  facets: OrderWorkspaceFacets;
}

@Injectable({
  providedIn: 'root',
})
export class OperationsApiService {
  private readonly api = inject(ApiClientService);
  private readonly finance = inject(FinanceApiService);

  listMyOrders(): Observable<PageResult<Order>> {
    return this.api.get<PageResult<Order>>('/orders/me?limit=50');
  }

  listMyRentals(): Observable<PageResult<RentalOrder>> {
    return this.api.get<PageResult<RentalOrder>>('/rentals/me?limit=50');
  }

  listMyOrderWorkspace(filters: OrderWorkspaceFilters = {}): Observable<OrderWorkspacePage> {
    const params = new URLSearchParams({
      statusGroup: filters.statusGroup || 'ALL',
      kind: filters.kind || 'ALL',
      sort: filters.sort || 'PRIORITY',
      page: String(filters.page || 1),
      limit: String(filters.limit || 6),
    });

    if (filters.query) params.set('q', filters.query);

    return this.api.get<OrderWorkspacePage>(`/orders/me/workspace?${params.toString()}`);
  }

  listOrderChanges(id: string): Observable<{ order: Order; items: OrderChangeRequest[] }> {
    return this.api.get<{ order: Order; items: OrderChangeRequest[] }>(
      `/orders/${id}/change-requests`,
    );
  }

  proposeOrderChange(
    id: string,
    payload: { startAt: string; endAt: string; amount?: number; note?: string },
  ): Observable<OrderChangeRequest> {
    return this.api.post<OrderChangeRequest>(`/orders/${id}/change-requests`, payload);
  }

  answerOrderChange(
    id: string,
    requestId: string,
    action: 'accept' | 'reject' | 'withdraw',
    note?: string,
  ): Observable<OrderChangeRequest> {
    return this.api
      .patch<OrderChangeRequest>(
        `/orders/${id}/change-requests/${requestId}/${action}`,
        note ? { note } : {},
      )
      .pipe(
        // The Buyer may be the one accepting a dearer or cheaper package; the answer notice goes
        // to the proposer, so refresh the balance here as the rental change does.
        tap(() => {
          if (action === 'accept') this.finance.invalidateWallet();
        }),
      );
  }

  getOrder(id: string): Observable<Order> {
    return this.api.get<Order>(`/orders/${id}`);
  }

  acknowledgeOrder(id: string, note = '', trackingUnitIds?: string[]): Observable<Order> {
    return this.api.patch<Order>(`/orders/${id}/acknowledge`, {
      note,
      ...(trackingUnitIds ? { trackingUnitIds } : {}),
    });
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

  listOrderEvidence(id: string): Observable<FulfillmentEvidence[]> {
    return this.api.get<FulfillmentEvidence[]>(`/orders/${id}/evidence`);
  }

  uploadOrderEvidence(id: string, file: File, note?: string): Observable<FulfillmentEvidence> {
    return this.api.post<FulfillmentEvidence>(
      `/orders/${id}/evidence`,
      this.evidenceFormData(file, note),
    );
  }

  downloadOrderEvidence(id: string, evidenceId: string): Observable<Blob> {
    return this.api.getBlob(`/orders/${id}/evidence/${evidenceId}/download`);
  }

  removeOrderEvidence(id: string, evidenceId: string): Observable<FulfillmentEvidence> {
    return this.api.delete<FulfillmentEvidence>(`/orders/${id}/evidence/${evidenceId}`);
  }

  listRentalEvidence(id: string): Observable<FulfillmentEvidence[]> {
    return this.api.get<FulfillmentEvidence[]>(`/rentals/${id}/evidence`);
  }

  uploadRentalEvidence(id: string, file: File, note?: string): Observable<FulfillmentEvidence> {
    return this.api.post<FulfillmentEvidence>(
      `/rentals/${id}/evidence`,
      this.evidenceFormData(file, note),
    );
  }

  downloadRentalEvidence(id: string, evidenceId: string): Observable<Blob> {
    return this.api.getBlob(`/rentals/${id}/evidence/${evidenceId}/download`);
  }

  removeRentalEvidence(id: string, evidenceId: string): Observable<FulfillmentEvidence> {
    return this.api.delete<FulfillmentEvidence>(`/rentals/${id}/evidence/${evidenceId}`);
  }

  private evidenceFormData(file: File, note?: string): FormData {
    const formData = new FormData();
    formData.append('evidence', file);

    if (note?.trim()) {
      formData.append('note', note.trim());
    }

    return formData;
  }
}
