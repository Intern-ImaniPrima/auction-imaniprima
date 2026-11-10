import { DatePipe, DecimalPipe } from '@angular/common';
import { OrderUnitPicker } from '../../shared/order-unit-picker/order-unit-picker';
import { OrderVehicles } from '../../shared/order-vehicles/order-vehicles';
import { MemberActions } from '../../shared/member-actions/member-actions';
import { Component, OnInit, computed, effect, inject, signal } from '@angular/core';
import { FormBuilder, FormsModule, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { AppIcon } from '../../shared/icon/icon';
import { forkJoin } from 'rxjs';

import { FinanceApiService } from '../../core/finance-api.service';
import { FulfillmentEvidence, Order, OrderStatus, Payment, Wallet } from '../../core/models';
import { NotificationRealtimeService } from '../../core/notification-realtime.service';
import { orderCompletionReadiness } from '../../core/order-completion-readiness';
import { OperationsApiService } from '../../core/operations-api.service';
import { RealtimeOrderUpdate, realtimeOrderUpdate } from '../../core/order-realtime';
import { SessionService } from '../../core/session.service';
import { WorkspaceStoreService } from '../../core/workspace-store.service';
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
    DecimalPipe,
    ReactiveFormsModule,
    FormsModule,
    RouterLink,
    AppIcon,
    AdminOrderActionDialog,
    FulfillmentEvidencePanel,
    OrderTrackingPanel,
    OrderSpecificationSnapshotPanel,
  ],
  templateUrl: './auction-order-detail-page.html',
  styleUrls: ['./auction-order-detail-page.scss', './order-workspace.scss'],
})
export class AuctionOrderDetailPage implements OnInit {
  readonly serviceDurationLabel = serviceDurationLabel;
  private readonly fb = inject(FormBuilder);
  private readonly route = inject(ActivatedRoute);
  private readonly financeApi = inject(FinanceApiService);
  private readonly notificationRealtime = inject(NotificationRealtimeService);
  private readonly operationsApi = inject(OperationsApiService);
  readonly session = inject(SessionService);
  private readonly store = inject(WorkspaceStoreService);

  readonly order = signal<Order | null>(null);
  readonly originalContractAmount = computed(() => originalOrderAmount(this.order()));
  readonly showTracking = computed(() => showOrderTracking(this.order()));
  readonly wallet = signal<Wallet | null>(null);
  readonly payment = signal<Payment | null>(null);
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

  readonly topUpForm = this.fb.nonNullable.group({
    amount: [100000, [Validators.required, Validators.min(0.01), Validators.max(999999999999.99)]],
  });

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

  constructor() {
    effect(() => {
      if (this.order()?.status !== 'PENDING_PAYMENT') this.paymentReviewOpen.set(false);
    });
    effect((onCleanup) => {
      const intervalId = window.setInterval(() => this.completionClock.set(new Date()), 1_000);
      onCleanup(() => window.clearInterval(intervalId));
    });

    effect(() => {
      const update = realtimeOrderUpdate(this.notificationRealtime.latestNotification());
      const order = this.order();

      if (
        this.session.mode() !== 'api' ||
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

      if (reconnected && order && this.session.mode() === 'api') {
        this.refreshFromRealtime(order.id);
      }
    });
  }

  ngOnInit(): void {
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

  topUp(): void {
    const order = this.order();
    if (!order || !this.isBuyer() || this.topUpForm.invalid || this.action()) {
      this.topUpForm.markAllAsTouched();
      return;
    }

    const amount = this.topUpForm.controls.amount.value;
    this.action.set('TOP_UP');
    this.clearFeedback();

    if (this.session.mode() === 'demo') {
      this.wallet.set(
        this.store.topUpWallet(this.session.user(), {
          amount,
          currency: order.currency,
          description: 'Top up untuk pembayaran pesanan lelang',
        }),
      );
      this.notice.set('Saldo wallet berhasil ditambahkan.');
      this.action.set(null);
      return;
    }

    this.financeApi
      .topUp(amount, order.currency, 'Top up untuk pembayaran pesanan lelang')
      .subscribe({
        next: (wallet) => {
          this.wallet.set(wallet);
          this.notice.set('Saldo wallet berhasil ditambahkan.');
          this.action.set(null);
        },
        error: (error) => {
          this.error.set(error?.error?.message || 'Top-up belum berhasil.');
          this.action.set(null);
        },
      });
  }

  pay(): void {
    const order = this.order();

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

    if (this.session.mode() === 'demo') {
      try {
        this.payment.set(this.store.payAuctionOrder(this.session.user(), order.id));
        this.order.set(this.store.orders().find((item) => item.id === order.id) || order);
        this.wallet.set(this.store.ensureWallet(this.session.user()));
        this.paymentReviewOpen.set(false);
      } catch (error) {
        this.error.set(error instanceof Error ? error.message : 'Pembayaran belum berhasil.');
      } finally {
        this.action.set(null);
      }
      return;
    }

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

  suggestedTopUp(): number {
    const shortfall = this.shortfall();
    return shortfall > 0 ? Math.ceil(shortfall / 10000) * 10000 : 100000;
  }

  acknowledgeReadiness(): void {
    const order = this.order();
    if (order?.trackingMode === 'SIMULATED' && !this.trackingUnitIds()) {
      this.error.set('Pilih kendaraan sesuai jumlah pesanan terlebih dahulu.');
      return;
    }
    if (
      !order ||
      order.orderType !== 'REVERSE_AUCTION' ||
      !this.isSeller() ||
      order.status !== 'CONFIRMED' ||
      order.sellerAcknowledgedAt ||
      this.acknowledgementBusy() ||
      this.orderActionBusy()
    )
      return;
    if (this.acknowledgementNote.trim().length > 500) {
      this.error.set('Catatan kesiapan maksimal 500 karakter.');
      return;
    }
    this.clearFeedback();
    this.acknowledgementBusy.set(true);
    if (this.session.mode() === 'demo') {
      const success = this.store.acknowledgeAuctionOrder(
        this.session.user(),
        order.id,
        this.acknowledgementNote,
      );
      if (success) {
        this.order.set(this.store.orders().find((item) => item.id === order.id) || order);
        this.notice.set('Kesiapan dikonfirmasi. Buyer telah diberi tahu.');
      } else this.error.set('Kesiapan belum dapat dikonfirmasi.');
      this.acknowledgementBusy.set(false);
      return;
    }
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

  useSuggestedTopUp(): void {
    this.topUpForm.controls.amount.setValue(this.suggestedTopUp());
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

    if (order.status === 'COMPLETED') return 'complete';
    if (order.status === 'CANCELLED') {
      if (stepIndex[step] <= stepIndex.SELECTED) return 'complete';
      if (step === 'PAYMENT' && order.confirmedAt) return 'complete';
      return 'upcoming';
    }

    const activeIndex = order.status === 'CONFIRMED' ? stepIndex.FULFILLMENT : stepIndex.PAYMENT;
    if (stepIndex[step] < activeIndex) return 'complete';
    if (stepIndex[step] === activeIndex) return 'active';
    return 'upcoming';
  }

  canCancel(): boolean {
    return this.isAdmin() && this.order()?.status === 'PENDING_PAYMENT';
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

    if (this.session.mode() === 'demo') {
      const successful =
        action === 'CANCEL'
          ? this.store.cancelAuctionOrder(this.session.user(), order.id)
          : this.store.completeAuctionOrder(this.session.user(), order.id, completionNote!);
      this.order.set(this.store.orders().find((item) => item.id === order.id) || order);
      this.orderActionBusy.set(null);

      if (successful) {
        this.notice.set(
          action === 'CANCEL'
            ? 'Pesanan reverse auction berhasil dibatalkan.'
            : 'Pesanan reverse auction berhasil diselesaikan.',
        );
      } else {
        this.error.set('Status pesanan sudah berubah dan tindakan tidak dapat dijalankan.');
      }
      return;
    }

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
    const labels: Record<OrderStatus, string> = {
      PENDING_PAYMENT: 'Menunggu pembayaran',
      CONFIRMED: 'Dikonfirmasi',
      COMPLETED: 'Selesai',
      CANCELLED: 'Dibatalkan',
    };
    return labels[status];
  }

  shortReference(reference: string): string {
    return reference.length > 12 ? reference.slice(-8).toUpperCase() : reference.toUpperCase();
  }

  orderTypeLabel(order: Order): string {
    return order.orderType === 'REVERSE_AUCTION' ? 'Lelang balik' : 'Lelang maju';
  }

  updateFulfillmentEvidence(evidence: FulfillmentEvidence[]): void {
    this.order.update((order) => (order ? { ...order, fulfillmentEvidence: evidence } : order));
  }

  private load(orderId: string): void {
    this.loading.set(true);
    this.loadFailed.set(false);
    this.error.set(null);

    if (this.session.mode() === 'demo') {
      const order = (
        this.isAdmin() ? this.store.orders() : this.store.ordersForUser(this.session.user())
      ).find((item) => item.id === orderId);
      this.order.set(order || null);
      if (order?.buyerId === this.session.user().id) {
        this.wallet.set(this.store.ensureWallet(this.session.user()));
      }
      this.syncSuggestedAmount();
      this.loading.set(false);
      return;
    }

    this.operationsApi.getOrder(orderId).subscribe({
      next: (order) => {
        this.order.set(order);
        if (order.buyerId !== this.session.user().id) {
          this.loading.set(false);
          return;
        }

        this.financeApi.getWallet().subscribe({
          next: (wallet) => {
            this.wallet.set(wallet);
            this.syncSuggestedAmount();
            this.loading.set(false);
          },
          error: (error) => {
            this.loadFailed.set(true);
            this.error.set(error?.error?.message || 'Wallet belum dapat dimuat.');
            this.loading.set(false);
          },
        });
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

        this.error.set('Perubahan realtime diterima, tetapi detail terbaru belum dapat dimuat.');
      },
    });
  }

  private syncSuggestedAmount(): void {
    this.topUpForm.controls.amount.setValue(this.suggestedTopUp());
  }

  private clearFeedback(): void {
    this.notice.set(null);
    this.error.set(null);
  }
}
