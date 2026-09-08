import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';

import { Order, PageResult, RentalOrder } from './models';
import { ApiClientService } from './api-client.service';

@Injectable({
  providedIn: 'root',
})
export class OperationsApiService {
  private readonly api = inject(ApiClientService);

  listMyOrders(): Observable<PageResult<Order>> {
    return this.api.get<PageResult<Order>>('/orders/me?limit=50');
  }

  listMyRentals(): Observable<PageResult<RentalOrder>> {
    return this.api.get<PageResult<RentalOrder>>('/rentals/me?limit=50');
  }

  getOrder(id: string): Observable<Order> {
    return this.api.get<Order>(`/orders/${id}`);
  }

  cancelOrder(id: string, reason?: string): Observable<Order> {
    return this.api.patch<Order>(`/orders/${id}/cancel`, reason ? { reason } : {});
  }

  completeOrder(id: string, completionNote: string): Observable<Order> {
    return this.api.patch<Order>(`/orders/${id}/complete`, { completionNote });
  }

  cancelRental(id: string, reason?: string): Observable<RentalOrder> {
    return this.api.patch<RentalOrder>(`/rentals/${id}/cancel`, reason ? { reason } : {});
  }

  completeRental(id: string, completionNote: string): Observable<RentalOrder> {
    return this.api.patch<RentalOrder>(`/rentals/${id}/complete`, { completionNote });
  }
}
