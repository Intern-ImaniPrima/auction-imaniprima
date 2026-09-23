import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';

import {
  Order,
  PageResult,
  Payment,
  PaymentReceipt,
  PaymentTargetType,
  RentalOrder,
  Wallet,
  WalletTransaction,
} from './models';
import { ApiClientService } from './api-client.service';

@Injectable({
  providedIn: 'root',
})
export class FinanceApiService {
  private readonly api = inject(ApiClientService);

  getWallet(): Observable<Wallet> {
    return this.api.get<Wallet>('/wallet/me');
  }

  topUp(
    amount: number,
    currency = 'IDR',
    description?: string,
    idempotencyKey = crypto.randomUUID(),
  ): Observable<Wallet> {
    return this.api.post<Wallet>(
      '/wallet/top-ups',
      {
        amount,
        currency,
        description,
      },
      { idempotencyKey },
    );
  }

  listWalletTransactions(): Observable<PageResult<WalletTransaction>> {
    return this.api.get<PageResult<WalletTransaction>>('/wallet/transactions?limit=10');
  }

  listMyOrders(): Observable<PageResult<Order>> {
    return this.api.get<PageResult<Order>>('/orders/me?limit=20');
  }

  listMyRentals(): Observable<PageResult<RentalOrder>> {
    return this.api.get<PageResult<RentalOrder>>('/rentals/me?limit=20');
  }

  listMyPayments(): Observable<PageResult<Payment>> {
    return this.api.get<PageResult<Payment>>('/payments/me?limit=10');
  }

  pay(
    targetType: PaymentTargetType,
    targetId: string,
    idempotencyKey = crypto.randomUUID(),
  ): Observable<Payment> {
    return this.api.post<Payment>(
      '/payments',
      {
        targetType,
        targetId,
      },
      { idempotencyKey },
    );
  }

  getReceipt(targetType: PaymentTargetType, targetId: string): Observable<PaymentReceipt> {
    return this.api.get<PaymentReceipt>(`/payments/receipts/${targetType}/${targetId}`);
  }
}
