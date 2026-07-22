import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';

import {
  Auction,
  Bid,
  Notification,
  Order,
  PageResult,
  Payment,
  RentalOrder,
  ServiceRequest,
  VerificationRequest,
  WalletTransaction
} from './models';
import { ApiClientService } from './api-client.service';

@Injectable({
  providedIn: 'root'
})
export class AdminApiService {
  private readonly api = inject(ApiClientService);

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

  listVerifications(): Observable<PageResult<VerificationRequest>> {
    return this.api.get<PageResult<VerificationRequest>>('/verifications?limit=50');
  }

  listWalletTransactions(): Observable<PageResult<WalletTransaction>> {
    return this.api.get<PageResult<WalletTransaction>>('/wallet/transactions/all?limit=50');
  }

  listNotifications(): Observable<PageResult<Notification>> {
    return this.api.get<PageResult<Notification>>('/notifications?limit=50');
  }

  reviewVerification(
    id: string,
    decision: 'APPROVE' | 'REJECT',
    reviewNote?: string
  ): Observable<VerificationRequest> {
    return this.api.patch<VerificationRequest>(`/verifications/${id}/review`, {
      decision,
      reviewNote
    });
  }

  closeAuction(id: string): Observable<Auction> {
    return this.api.patch<Auction>(`/auctions/${id}/close`);
  }

  cancelOrder(id: string): Observable<Order> {
    return this.api.patch<Order>(`/orders/${id}/cancel`);
  }

  completeOrder(id: string): Observable<Order> {
    return this.api.patch<Order>(`/orders/${id}/complete`);
  }

  cancelRental(id: string): Observable<RentalOrder> {
    return this.api.patch<RentalOrder>(`/rentals/${id}/cancel`);
  }

  completeRental(id: string): Observable<RentalOrder> {
    return this.api.patch<RentalOrder>(`/rentals/${id}/complete`);
  }
}
