import { TopUpForm } from '../../shared/top-up-form/top-up-form';
import { DatePipe } from '@angular/common';
import { OrderUnitPicker } from '../../shared/order-unit-picker/order-unit-picker';
import { OrderVehicles } from '../../shared/order-vehicles/order-vehicles';
import { MemberActions } from '../../shared/member-actions/member-actions';
import { Component, DestroyRef, OnInit, computed, effect, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { AppIcon } from '../../shared/icon/icon';
import { Subscription, distinctUntilChanged, forkJoin, map, of, switchMap } from 'rxjs';
import { catchError } from 'rxjs/operators';

import { FinanceApiService } from '../../core/finance-api.service';
import { RetryIntent } from '../../core/retry-intent';
import {
  FulfillmentEvidence,
  Order,
  OrderStatus,
  Payment,
  PaymentSimulationMode,
  Wallet,
} from '../../core/models';
import { NotificationRealtimeService } from '../../core/notification-realtime.service';
import { orderCompletionReadiness } from '../../core/order-completion-readiness';
import {
  resolveOrderStepState,
  validateReadinessAcknowledgement,
} from '../../core/order-detail-helpers';
import { orderStatusLabel, shortReference } from '../../core/order-display';
import { OperationsApiService } from '../../core/operations-api.service';
import { RealtimeOrderUpdate, realtimeOrderUpdate } from '../../core/order-realtime';
import { SessionService } from '../../core/session.service';
import {
  AdminOrderAction,
  AdminOrderActionConfirmation,
  AdminOrderActionDialog,
} from '../../shared/admin-order-action-dialog/admin-order-action-dialog';
import { FulfillmentEvidencePanel } from '../../shared/fulfillment-evidence-panel/fulfillment-evidence-panel';
import { OrderTrackingPanel } from '../../shared/order-tracking/order-tracking';
import { OrderSpecificationSnapshotPanel } from '../../shared/order-specification-snapshot/order-specification-snapshot';
import { PaymentReviewDialog } from '../../shared/payment-review-dialog/payment-review-dialog';
import { BookingRangePipe } from '../../shared/booking-range.pipe';
import { serviceDurationLabel } from '../../core/service-pricing';
import { subtractMoney } from '../../core/money';
import { originalOrderAmount } from '../../core/original-order-amount';
import { showOrderTracking } from '../../core/order-tracking-visibility';

import { MoneyPipe } from '../../shared/money.pipe';
import { OrderChangePanel } from '../../shared/order-change-panel/order-change-panel';
import { NotificationTextPipe } from '../../shared/notification-text.pipe';
import { ToastService } from '../../shared/feedback/toast.service';
import { Spinner } from '../../shared/spinner/spinner';

type AuctionOrderStep = 'REQUEST' | 'AUCTION' | 'SELECTED' | 'PAYMENT' | 'FULFILLMENT';
type StepState = 'complete' | 'active' | 'upcoming';

@Component({
  selector: 'app-auction-order-detail-page',
  imports: [
    OrderUnitPicker,
    OrderVehicles,
    OrderChangePanel,
    NotificationTextPipe,
    MoneyPipe,
    MemberActions,
    DatePipe,
    BookingRangePipe,
    PaymentReviewDialog,
    FormsModule,
    RouterLink,
    AppIcon,
    AdminOrderActionDialog,
    FulfillmentEvidencePanel,
    TopUpForm,
    OrderTrackingPanel,
    OrderSpecificationSnapshotPanel,
    Spinner,
  ],
  templateUrl: './auction-order-detail-page.html',
  styleUrls: ['./auction-order-detail-page.scss', './order-workspace.scss'],
})
export class AuctionOrderDetailPage implements OnInit {
  private readonly topUpIntent = new RetryIntent();
  readonly serviceDurationLabel = serviceDurationLabel;
  private readonly toast = inject(ToastService);
  private readonly route = inject(ActivatedRoute);
  private readonly financeApi = inject(FinanceApiService);
  private readonly notificationRealtime = inject(NotificationRealtimeService);
  private readonly operationsApi = inject(OperationsApiService);
  readonly session = inject(SessionService);

  readonly order = signal<Order | null>(null);
  readonly originalContractAmount = computed(() => originalOrderAmount(this.order()));
  readonly showTracking = computed(() => showOrderTracking(this.order()));
  readonly wallet = signal<Wallet | null>(null);
  readonly payment = signal<Payment | null>(null);
  readonly paymentMode = signal<PaymentSimulationMode>('WALLET');
  readonly isMarkAsPaidMode = computed(() => this.paymentMode() === 'MARK_AS_PAID');
  readonly acknowledgementBusy = signal(false);
  acknowledgementNote = '';
  readonly trackingUnitIds = signal<string[] | null>(null);
  readonly vehiclesBusy = signal(false);
  readonly vehiclesVersion = signal(0);
  // A paid order with tracking can get another set of vehicles until its schedule starts.
  readonly canChangeVehicles = computed(() => {
    const order = this.order();
    return (
      !!order &&
      this.isSeller() &&
      order.orderType === 'REVERSE_AUCTION' &&
      order.status === 'CONFIRMED' &&
      order.trackingMode === 'SIMULATED' &&
      !!order.bookingStartAt &&
      new Date(order.bookingStartAt).getTime() > this.completionClock().getTime()
    );
  });
  readonly paymentReviewOpen = signal(false);
  readonly loading = signal(true);
  readonly loadFailed = signal(false);
  readonly action = signal<'TOP_UP' | 'PAY' | null>(null);
  readonly orderActionBusy = signal<AdminOrderAction | null>(null);
  readonly orderConfirmation = signal<AdminOrderAction | null>(null);
  readonly notice = signal<string | null>(null);
  readonly error = signal<string | null>(null);
  private readonly completionClock = signal(new Date());

  readonly isBuyer = computed(() => this.order()?.buyerId === this.session.user().id);
  readonly isSeller = computed(() => this.order()?.vendorId === this.session.user().id);
  readonly isAdmin = computed(() => this.session.user().roles.includes('ADMIN'));
  readonly isPaid = computed(() => ['CONFIRMED', 'COMPLETED'].includes(this.order()?.status || ''));
  readonly paymentExpired = computed(() => {
    const order = this.order();
    return (
      order?.status === 'PENDING_PAYMENT' &&
      Boolean(order.paymentExpiresAt) &&
      Date.parse(order.paymentExpiresAt!) <= this.completionClock().getTime()
    );
  });
  readonly completionReadiness = computed(() => {
    const order = this.order();
    if (!order) {
      return { allowed: false, blockReason: 'STATUS' as const, allowedAt: null };
    }

    return orderCompletionReadiness({
      status: order.status,
      vendorId: order.vendorId,
      currentUserId: this.session.user().id,
      isAdmin: this.isAdmin(),
      scheduledStartAt: order.bookingStartAt,
      scheduledEndAt: order.bookingEndAt,
      now: this.completionClock(),
    });
  });
  readonly buyerRequestId = computed(() =>
    this.isBuyer() ? this.order()?.serviceRequestId || null : null,
  );
  readonly pageHeading = computed(() => {
    const status = this.order()?.status;
    if (status === 'PENDING_PAYMENT') {
      return this.isBuyer() ? 'Selesaikan pembayaran pesanan' : 'Menunggu pembayaran buyer';
    }
    if (status === 'CONFIRMED') {
      return this.isSeller() ? 'Pesanan siap dipenuhi' : 'Pesanan sudah dikonfirmasi';
    }
    if (status === 'COMPLETED') return 'Pesanan telah selesai';
    return 'Pesanan dibatalkan';
  });
  /** The agreed price plus the simulated deposit, charged together. */
  readonly totalDue = computed(() => {
    const order = this.order();
    return order ? order.amount + (order.depositAmount ?? 0) : 0;
  });
  readonly shortfall = computed(() => {
    if (!this.order()) return 0;
    return Math.max(0, subtractMoney(this.totalDue(), this.wallet()?.balance || 0));
  });
  readonly timeline = computed(() =>
    [...(this.order()?.timeline || [])].sort(
      (left, right) => Date.parse(left.occurredAt) - Date.parse(right.occurredAt),
    ),
  );
  readonly fulfillmentStartAt = computed(
    () =>
      this.order()?.bookingStartAt ||
      this.order()?.serviceRequest?.startAt ||
      this.order()?.availability?.startAt ||
      null,
  );
  readonly fulfillmentEndAt = computed(
    () =>
      this.order()?.bookingEndAt ||
      this.order()?.serviceRequest?.endAt ||
      this.order()?.availability?.endAt ||
      null,
  );

  private lastRealtimeNotificationId = this.notificationRealtime.latestNotification()?.id || null;
  private realtimeWasConnected = this.notificationRealtime.connected();
  private realtimeRefreshSequence = 0;
  private readonly destroyRef = inject(DestroyRef);
  private loadSubscription: Subscription | null = null;

  constructor() {
    effect(() => {
      if (this.order()?.status !== 'PENDING_PAYMENT') this.paymentReviewOpen.set(false);
    });
    effect((onCleanup) => {
      const order = this.order();
      if (!order || order.status === 'COMPLETED' || order.status === 'CANCELLED') {
        return;
      }
      const intervalId = window.setInterval(() => this.completionClock.set(new Date()), 1_000);
      onCleanup(() => window.clearInterval(intervalId));
    });

    effect(() => {
      const update = realtimeOrderUpdate(this.notificationRealtime.latestNotification());
      const order = this.order();

      if (
        !update ||
        !order ||
        update.notificationId === this.lastRealtimeNotificationId ||
        update.targetType !== 'AUCTION_ORDER' ||
        update.targetId !== order.id
      ) {
        return;
      }

      this.lastRealtimeNotificationId = update.notificationId;
      this.refreshFromRealtime(order.id, update);
    });

    effect(() => {
      const connected = this.notificationRealtime.connected();
      const order = this.order();
      const reconnected = connected && !this.realtimeWasConnected;
      this.realtimeWasConnected = connected;

      if (reconnected && order) {
        this.refreshFromRealtime(order.id);
      }
    });
  }

  ngOnInit(): void {
    this.destroyRef.onDestroy(() => this.loadSubscription?.unsubscribe());
    if (this.route.paramMap) {
      this.route.paramMap
        .pipe(
          map((params) => params.get('id')),
          distinctUntilChanged(),
          takeUntilDestroyed(this.destroyRef),
        )
        .subscribe((orderId) => {
          if (!orderId) {
            this.error.set('Pesanan tidak ditemukan.');
            this.loading.set(false);
            return;
          }
          this.load(orderId);
        });
      return;
    }

    const orderId = this.route.snapshot.paramMap.get('id');

    if (!orderId) {
      this.error.set('Pesanan tidak ditemukan.');
      this.loading.set(false);
      return;
    }

    this.load(orderId);
  }

  retryLoad(): void {
    const orderId = this.route.snapshot.paramMap.get('id');
    if (orderId) this.load(orderId);
  }

  topUp(amount: number): void {
    const order = this.order();
    if (this.isMarkAsPaidMode()) {
      this.error.set('Pembayaran dikonfirmasi secara manual; saldo wallet tidak digunakan.');
      return;
    }
    if (!order || !this.isBuyer() || !(amount > 0) || this.paymentExpired() || this.action())
      return;

    this.action.set('TOP_UP');
    this.clearFeedback();

    this.financeApi
      .topUp(
        amount,
        order.currency,
        'Isi saldo untuk pembayaran pesanan lelang',
        this.topUpIntent.forPayload({ amount, orderId: order.id, currency: order.currency }),
      )
      .subscribe({
        next: (wallet) => {
          this.topUpIntent.clear();
          this.wallet.set(wallet);
          this.toast.success('Saldo wallet berhasil ditambahkan.');
          this.action.set(null);
        },
        error: (error) => {
          this.error.set(error?.error?.message || 'Isi saldo belum berhasil.');
          this.action.set(null);
        },
      });
  }

  pay(): void {
    const order = this.order();
    if (this.isMarkAsPaidMode()) {
      this.error.set('Pembayaran dikonfirmasi secara manual; saldo wallet tidak digunakan.');
      return;
    }

    if (
      !order ||
      !this.isBuyer() ||
      order.status !== 'PENDING_PAYMENT' ||
      this.shortfall() > 0 ||
      this.paymentExpired() ||
      this.action()
    ) {
      return;
    }

    this.action.set('PAY');
    this.clearFeedback();

    this.financeApi.pay('AUCTION_ORDER', order.id).subscribe({
      next: (payment) => {
        this.paymentReviewOpen.set(false);
        this.payment.set(payment);
        this.refreshAfterPayment(order.id);
      },
      error: (error) => {
        this.error.set(error?.error?.message || 'Pembayaran belum berhasil.');
        this.action.set(null);
      },
    });
  }

  acknowledgeReadiness(): void {
    const order = this.order();
    const guard = validateReadinessAcknowledgement({
      hasOrder: Boolean(order && order.orderType === 'REVERSE_AUCTION'),
      trackingMode: order?.trackingMode,
      trackingUnitIds: this.trackingUnitIds(),
      status: order?.status,
      isSeller: this.isSeller(),
      sellerAcknowledgedAt: order?.sellerAcknowledgedAt,
      busy: Boolean(this.acknowledgementBusy() || this.orderActionBusy()),
      note: this.acknowledgementNote,
    });
    if (guard.error) {
      this.error.set(guard.error);
      return;
    }
    if (!guard.canSubmit || !order) return;
    this.clearFeedback();
    this.acknowledgementBusy.set(true);

    const request =
      order.trackingMode === 'SIMULATED'
        ? this.operationsApi.acknowledgeOrder(
            order.id,
            this.acknowledgementNote.trim(),
            this.trackingUnitIds()!,
          )
        : this.operationsApi.acknowledgeOrder(order.id, this.acknowledgementNote.trim());
    request.subscribe({
      next: (updated) => {
        this.order.set(updated);
        this.notice.set('Kesiapan dikonfirmasi. Buyer telah diberi tahu.');
        this.acknowledgementBusy.set(false);
      },
      error: (error) => {
        this.error.set(error?.error?.message || 'Kesiapan belum tersimpan. Silakan coba lagi.');
        this.acknowledgementBusy.set(false);
      },
    });
  }

  // Readiness again with the new set: the server swaps this order's vehicles atomically and keeps
  // every other order in the units' queues.
  changeVehicles(trackingUnitIds: string[]): void {
    const order = this.order();
    if (
      !order ||
      !this.canChangeVehicles() ||
      this.vehiclesBusy() ||
      !order.bookingStartAt ||
      Date.parse(order.bookingStartAt) <= Date.now()
    )
      return;
    this.clearFeedback();
    this.vehiclesBusy.set(true);
    this.operationsApi.acknowledgeOrder(order.id, '', trackingUnitIds).subscribe({
      next: () => {
        this.vehiclesBusy.set(false);
        this.vehiclesVersion.update((version) => version + 1);
        this.notice.set('Kendaraan pesanan diperbarui.');
      },
      error: (error) => {
        this.vehiclesBusy.set(false);
        this.error.set(
          error?.error?.message || 'Kendaraan belum dapat diganti. Silakan coba lagi.',
        );
      },
    });
  }

  stepState(step: AuctionOrderStep): StepState {
    const order = this.order();
    if (!order) return 'upcoming';

    const stepIndex: Record<AuctionOrderStep, number> = {
      REQUEST: 0,
      AUCTION: 1,
      SELECTED: 2,
      PAYMENT: 3,
      FULFILLMENT: 4,
    };

    return resolveOrderStepState(step, order.status, stepIndex, {
      confirmedStepIndex: stepIndex.FULFILLMENT,
      pendingStepIndex: stepIndex.PAYMENT,
      cancelledComplete: (candidate) =>
        stepIndex[candidate] <= stepIndex.SELECTED ||
        (candidate === 'PAYMENT' && Boolean(order.confirmedAt)),
    });
  }

  canCancel(): boolean {
    return (
      (this.isAdmin() || (this.isBuyer() && !this.order()?.orderGroupId)) &&
      this.order()?.status === 'PENDING_PAYMENT'
    );
  }

  canComplete(): boolean {
    return this.completionReadiness().allowed;
  }

  requestOrderAction(action: AdminOrderAction): void {
    if (
      (action === 'CANCEL' && !this.canCancel()) ||
      (action === 'COMPLETE' && !this.canComplete())
    ) {
      return;
    }

    this.clearFeedback();
    this.orderConfirmation.set(action);
  }

  dismissOrderConfirmation(): void {
    if (this.orderActionBusy()) return;
    this.orderConfirmation.set(null);
  }

  confirmOrderAction(confirmation: AdminOrderActionConfirmation): void {
    const order = this.order();
    const action = confirmation.action;
    const completionNote = confirmation.completionNote;
    if (!order || this.orderConfirmation() !== action || this.orderActionBusy()) return;
    if (action === 'COMPLETE' && !completionNote) return;

    this.orderConfirmation.set(null);
    this.orderActionBusy.set(action);
    this.clearFeedback();

    const request =
      action === 'CANCEL'
        ? this.operationsApi.cancelOrder(order.id, confirmation.reason)
        : this.operationsApi.completeOrder(order.id, completionNote!);
    request.subscribe({
      next: (updated) => {
        this.order.set(updated);
        this.orderActionBusy.set(null);
        this.notice.set(
          action === 'CANCEL'
            ? 'Pesanan reverse auction berhasil dibatalkan.'
            : 'Pesanan reverse auction berhasil diselesaikan.',
        );
      },
      error: (error) => {
        this.error.set(error?.error?.message || 'Tindakan pesanan belum dapat diselesaikan.');
        this.orderActionBusy.set(null);
      },
    });
  }

  statusLabel(status: OrderStatus): string {
    return orderStatusLabel(status);
  }

  shortReference(reference: string): string {
    return shortReference(reference);
  }

  orderTypeLabel(order: Order): string {
    return order.orderType === 'REVERSE_AUCTION' ? 'Lelang balik' : 'Lelang maju';
  }

  updateFulfillmentEvidence(evidence: FulfillmentEvidence[]): void {
    this.order.update((order) => (order ? { ...order, fulfillmentEvidence: evidence } : order));
  }

  private load(orderId: string): void {
    this.loadSubscription?.unsubscribe();
    this.loading.set(true);
    this.loadFailed.set(false);
    this.error.set(null);

    const policy$ = (this.financeApi.getBookingPolicy?.() ?? of(null)).pipe(
      catchError(() => of(null)),
    );

    this.loadSubscription = forkJoin({
      order: this.operationsApi.getOrder(orderId),
      policy: policy$,
    })
      .pipe(
        switchMap(({ order, policy }) => {
          if (policy?.paymentSimulationMode) {
            this.paymentMode.set(policy.paymentSimulationMode);
          }
          this.order.set(order);
          if (order.buyerId !== this.session.user().id || this.isMarkAsPaidMode()) {
            return of<{ wallet: Wallet | null; walletError: string | null }>({
              wallet: null,
              walletError: null,
            });
          }
          return this.financeApi.getWallet().pipe(
            map((wallet) => ({ wallet, walletError: null as string | null })),
            catchError((error) =>
              of({
                wallet: null,
                walletError: (error?.error?.message as string) || 'Wallet belum dapat dimuat.',
              }),
            ),
          );
        }),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: ({ wallet, walletError }) => {
          if (walletError) {
            this.loadFailed.set(true);
            this.error.set(walletError);
          } else if (wallet) {
            this.wallet.set(wallet);
          }
          this.loading.set(false);
        },
        error: (error) => {
          this.order.set(null);
          this.wallet.set(null);
          this.loadFailed.set(true);
          this.error.set(error?.error?.message || 'Detail pesanan belum dapat dimuat.');
          this.loading.set(false);
        },
      });
  }

  private refreshAfterPayment(orderId: string): void {
    forkJoin({
      order: this.operationsApi.getOrder(orderId),
      wallet: this.financeApi.getWallet(),
    }).subscribe({
      next: ({ order, wallet }) => {
        this.order.set(order);
        this.wallet.set(wallet);
        this.action.set(null);
      },
      error: () => {
        this.notice.set('Pembayaran berhasil. Muat ulang halaman untuk melihat status terbaru.');
        this.action.set(null);
      },
    });
  }

  private refreshFromRealtime(orderId: string, update: RealtimeOrderUpdate | null = null): void {
    const sequence = ++this.realtimeRefreshSequence;

    this.operationsApi.getOrder(orderId).subscribe({
      next: (order) => {
        if (sequence !== this.realtimeRefreshSequence) return;

        this.order.set(order);
        if (update) this.notice.set(update.message);
        this.error.set(null);
      },
      error: () => {
        if (sequence !== this.realtimeRefreshSequence || !update) return;

        this.error.set('Pembaruan terbaru belum dapat dimuat. Muat ulang halaman.');
      },
    });
  }

  private clearFeedback(): void {
    this.notice.set(null);
    this.error.set(null);
  }
}
