import { Injectable, inject, signal } from '@angular/core';
import { Observable, tap } from 'rxjs';

import {
  BookingPolicy,
  Order,
  OrderGroup,
  PageResult,
  Payment,
  PaymentReceipt,
  PaymentTargetType,
  RentalOrder,
  Wallet,
  WalletTransaction,
} from './models';
import { ApiClientService } from './api-client.service';
import { collectPages, collectedPage } from './pagination';
import { map } from 'rxjs';

@Injectable({
  providedIn: 'root',
})
export class FinanceApiService {
  private readonly api = inject(ApiClientService);
  readonly currentWallet = signal<Wallet | null>(null);
  readonly walletRevision = signal(0);

  invalidateWallet(): void {
    this.currentWallet.set(null);
    this.walletRevision.update((revision) => revision + 1);
  }

  getBookingPolicy(): Observable<BookingPolicy> {
    return this.api.get<BookingPolicy>('/meta/booking-policy');
  }

  getWallet(): Observable<Wallet> {
    const revision = this.walletRevision();
    return this.api.get<Wallet>('/wallet/me').pipe(
      tap((wallet) => {
        if (revision === this.walletRevision()) this.publishWallet(wallet);
      }),
    );
  }

  topUp(
    amount: number,
    currency = 'IDR',
    description?: string,
    idempotencyKey: string = crypto.randomUUID(),
  ): Observable<Wallet> {
    return this.api
      .post<Wallet>(
        '/wallet/top-ups',
        {
          amount,
          currency,
          description,
        },
        { idempotencyKey },
      )
      .pipe(tap((wallet) => this.publishWallet(wallet)));
  }

  listWalletTransactions(page = 1): Observable<PageResult<WalletTransaction>> {
    return this.api.get<PageResult<WalletTransaction>>(
      `/wallet/transactions?limit=10&page=${page}`,
    );
  }

  listMyOrders(): Observable<PageResult<Order>> {
    return collectPages((page) =>
      this.api.get<PageResult<Order>>(`/orders/me?limit=100&status=PENDING_PAYMENT&page=${page}`),
    ).pipe(map(collectedPage));
  }

  listMyRentals(): Observable<PageResult<RentalOrder>> {
    return collectPages((page) =>
      this.api.get<PageResult<RentalOrder>>(
        `/rentals/me?limit=100&status=PENDING_PAYMENT&page=${page}`,
      ),
    ).pipe(map(collectedPage));
  }

  listMyPayments(page = 1, status?: Payment['status']): Observable<PageResult<Payment>> {
    return this.api.get<PageResult<Payment>>(
      `/payments/me?limit=10&page=${page}${status ? `&status=${status}` : ''}`,
    );
  }

  pay(
    targetType: PaymentTargetType,
    targetId: string,
    idempotencyKey = crypto.randomUUID(),
  ): Observable<Payment> {
    return this.api
      .post<Payment>(
        '/payments',
        {
          targetType,
          targetId,
        },
        { idempotencyKey },
      )
      .pipe(
        tap(() => {
          this.invalidateWallet();
        }),
      );
  }

  /** One wallet debit for every Seller in a multi-Seller allocation. */
  payOrderGroup(id: string, idempotencyKey: string = crypto.randomUUID()): Observable<OrderGroup> {
    return this.api
      .post<OrderGroup>(`/order-groups/${id}/payments`, {}, { idempotencyKey })
      .pipe(tap(() => this.invalidateWallet()));
  }

  markOrderGroupPaid(
    id: string,
    note?: string,
    idempotencyKey: string = crypto.randomUUID(),
  ): Observable<OrderGroup> {
    return this.api.post<OrderGroup>(`/order-groups/${id}/mark-as-paid`, note ? { note } : {}, {
      idempotencyKey,
    });
  }

  getReceipt(targetType: PaymentTargetType, targetId: string): Observable<PaymentReceipt> {
    return this.api.get<PaymentReceipt>(`/payments/receipts/${targetType}/${targetId}`);
  }

  private publishWallet(wallet: Wallet): void {
    const current = this.currentWallet();
    if (
      current?.userId === wallet.userId &&
      Date.parse(current.updatedAt) > Date.parse(wallet.updatedAt)
    )
      return;
    this.currentWallet.set(wallet);
  }
}
