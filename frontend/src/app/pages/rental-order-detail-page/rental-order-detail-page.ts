import { DatePipe } from '@angular/common';
import { OrderUnitPicker } from '../../shared/order-unit-picker/order-unit-picker';
import { OrderVehicles } from '../../shared/order-vehicles/order-vehicles';
import { MemberActions } from '../../shared/member-actions/member-actions';
import { FormsModule } from '@angular/forms';
import { Component, OnInit, computed, effect, inject, signal } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { AppIcon } from '../../shared/icon/icon';

import {
  FulfillmentEvidence,
  OrderTimelineEvent,
  RentalOrder,
  RentalOrderStatus,
  User,
} from '../../core/models';
import { listingImageUrl as resolveListingImageUrl } from '../../core/listing-media';
import { orderCompletionReadiness } from '../../core/order-completion-readiness';
import { rentalDurationUnitLabel } from '../../core/rental-booking';
import { transactionAddress } from '../../core/region-address';
import { NotificationRealtimeService } from '../../core/notification-realtime.service';
import { OperationsApiService } from '../../core/operations-api.service';
import { RealtimeOrderUpdate, realtimeOrderUpdate } from '../../core/order-realtime';
import { RentalApiService } from '../../core/rental-api.service';
import { SessionService } from '../../core/session.service';
import { WorkspaceStoreService } from '../../core/workspace-store.service';
import {
  AdminOrderAction,
  AdminOrderActionConfirmation,
  AdminOrderActionDialog,
} from '../../shared/admin-order-action-dialog/admin-order-action-dialog';
import { FulfillmentEvidencePanel } from '../../shared/fulfillment-evidence-panel/fulfillment-evidence-panel';
import { OrderTrackingPanel } from '../../shared/order-tracking/order-tracking';
import { RentalChangePanel } from '../../shared/rental-change-panel/rental-change-panel';
import { OrderSpecificationSnapshotPanel } from '../../shared/order-specification-snapshot/order-specification-snapshot';

import { MoneyPipe } from '../../shared/money.pipe';
import { rentalAmountDue } from '../../core/money';
import { showOrderTracking } from '../../core/order-tracking-visibility';
import { NotificationTextPipe } from '../../shared/notification-text.pipe';
import { Spinner } from '../../shared/spinner/spinner';

type RentalStep = 'BOOKED' | 'PAID' | 'FULFILLMENT' | 'DONE';
type StepState = 'complete' | 'active' | 'upcoming';

@Component({
  selector: 'app-rental-order-detail-page',
  imports: [
    OrderUnitPicker,
    OrderVehicles,
    Spinner,
    NotificationTextPipe,
    MoneyPipe,
    MemberActions,
    FormsModule,
    DatePipe,

    RouterLink,
    AppIcon,
    AdminOrderActionDialog,
    FulfillmentEvidencePanel,
    OrderTrackingPanel,
    OrderSpecificationSnapshotPanel,
    RentalChangePanel,
  ],
  templateUrl: './rental-order-detail-page.html',
  styleUrl: './rental-order-detail-page.scss',
})
export class RentalOrderDetailPage implements OnInit {
  // Rent plus the simulated deposit, as charged at payment.
  readonly amountDue = rentalAmountDue;

  readonly transactionAddress = transactionAddress;
  private readonly route = inject(ActivatedRoute);
  private readonly notificationRealtime = inject(NotificationRealtimeService);
  private readonly operationsApi = inject(OperationsApiService);
  private readonly rentalApi = inject(RentalApiService);
  readonly session = inject(SessionService);
  private readonly store = inject(WorkspaceStoreService);

  readonly rental = signal<RentalOrder | null>(null);
  readonly showTracking = computed(() => showOrderTracking(this.rental()));
  readonly loading = signal(true);
  readonly loadFailed = signal(false);
  readonly actionBusy = signal<AdminOrderAction | null>(null);
  readonly confirmation = signal<AdminOrderAction | null>(null);
  readonly acknowledgementBusy = signal(false);
  acknowledgementNote = '';
  readonly trackingUnitIds = signal<string[] | null>(null);
  readonly vehiclesBusy = signal(false);
  readonly vehiclesVersion = signal(0);
  // A paid order with tracking can get another set of vehicles until its schedule starts.
  readonly canChangeVehicles = computed(() => {
    const rental = this.rental();
    return (
      !!rental &&
      this.isSeller() &&
      rental.status === 'CONFIRMED' &&
      rental.trackingMode === 'SIMULATED' &&
      !!rental.bookingStartAt &&
      new Date(rental.bookingStartAt).getTime() > this.completionClock().getTime()
    );
  });
  readonly notice = signal<string | null>(null);
  readonly error = signal<string | null>(null);
  private readonly brokenListingImageUrl = signal<string | null>(null);
  private readonly completionClock = signal(new Date());

  readonly isBuyer = computed(() => this.rental()?.buyerId === this.session.user().id);
  readonly isSeller = computed(() => this.rental()?.vendorId === this.session.user().id);
  readonly isAdmin = computed(() => this.session.user().roles.includes('ADMIN'));
  readonly timeline = computed(() =>
    [...this.buildTimeline(this.rental())].sort(
      (left, right) => Date.parse(right.occurredAt) - Date.parse(left.occurredAt),
    ),
  );
  readonly listingImageUrl = computed(() => {
    const imageUrl = resolveListingImageUrl(this.rental()?.asset);
    return imageUrl && this.brokenListingImageUrl() !== imageUrl ? imageUrl : null;
  });
  readonly completionReadiness = computed(() => {
    const rental = this.rental();
    if (!rental) {
      return { allowed: false, blockReason: 'STATUS' as const, allowedAt: null };
    }

    return orderCompletionReadiness({
      status: rental.status,
      vendorId: rental.vendorId,
      currentUserId: this.session.user().id,
      isAdmin: this.isAdmin(),
      scheduledStartAt: rental.bookingStartAt,
      scheduledEndAt: rental.bookingEndAt,
      now: this.completionClock(),
    });
  });

  private lastRealtimeNotificationId = this.notificationRealtime.latestNotification()?.id || null;
  private realtimeWasConnected = this.notificationRealtime.connected();
  private realtimeRefreshSequence = 0;

  constructor() {
    effect((onCleanup) => {
      const intervalId = window.setInterval(() => this.completionClock.set(new Date()), 1_000);
      onCleanup(() => window.clearInterval(intervalId));
    });

    effect(() => {
      const update = realtimeOrderUpdate(this.notificationRealtime.latestNotification());
      const rental = this.rental();

      if (
        this.session.mode() !== 'api' ||
        !update ||
        !rental ||
        update.notificationId === this.lastRealtimeNotificationId ||
        update.targetType !== 'RENTAL_ORDER' ||
        update.targetId !== rental.id
      ) {
        return;
      }

      this.lastRealtimeNotificationId = update.notificationId;
      this.refreshFromRealtime(rental.id, update);
    });

    effect(() => {
      const connected = this.notificationRealtime.connected();
      const rental = this.rental();
      const reconnected = connected && !this.realtimeWasConnected;
      this.realtimeWasConnected = connected;

      if (reconnected && rental && this.session.mode() === 'api') {
        this.refreshFromRealtime(rental.id);
      }
    });
  }

  ngOnInit(): void {
    const rentalId = this.route.snapshot.paramMap.get('id');
    const paymentCompleted = this.route.snapshot.queryParamMap?.get('payment') === 'success';

    if (!rentalId) {
      this.error.set('Pesanan sewa tidak ditemukan.');
      this.loading.set(false);
      return;
    }

    if (paymentCompleted) {
      this.notice.set('Pembayaran berhasil. Booking Anda sudah dikonfirmasi.');
    }

    this.load(rentalId);
  }

  retryLoad(): void {
    const rentalId = this.route.snapshot.paramMap.get('id');
    if (rentalId) this.load(rentalId);
  }

  statusLabel(status: RentalOrderStatus): string {
    const labels: Record<RentalOrderStatus, string> = {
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

  durationUnitLabel(value?: string | null): string {
    return rentalDurationUnitLabel(value);
  }

  markListingImageBroken(imageUrl: string): void {
    this.brokenListingImageUrl.set(imageUrl);
  }

  stepState(step: RentalStep): StepState {
    const status = this.rental()?.status;
    const stepIndex: Record<RentalStep, number> = {
      BOOKED: 0,
      PAID: 1,
      FULFILLMENT: 2,
      DONE: 3,
    };

    if (status === 'COMPLETED') return 'complete';
    if (status === 'CANCELLED') return step === 'BOOKED' ? 'complete' : 'upcoming';

    const activeIndex = status === 'CONFIRMED' ? 2 : 1;
    if (stepIndex[step] < activeIndex) return 'complete';
    if (stepIndex[step] === activeIndex) return 'active';
    return 'upcoming';
  }

  canCancel(): boolean {
    const rental = this.rental();
    return Boolean(
      rental &&
      rental.status === 'PENDING_PAYMENT' &&
      (this.isAdmin() ||
        rental.buyerId === this.session.user().id ||
        rental.vendorId === this.session.user().id),
    );
  }

  canComplete(): boolean {
    return this.completionReadiness().allowed;
  }

  acknowledgeReadiness(): void {
    const rental = this.rental();
    if (rental?.trackingMode === 'SIMULATED' && !this.trackingUnitIds()) {
      this.error.set('Pilih kendaraan sesuai jumlah pesanan terlebih dahulu.');
      return;
    }
    if (
      !rental ||
      !this.isSeller() ||
      rental.status !== 'CONFIRMED' ||
      rental.sellerAcknowledgedAt ||
      this.acknowledgementBusy() ||
      this.actionBusy()
    )
      return;
    if (this.acknowledgementNote.trim().length > 500) {
      this.error.set('Catatan kesiapan maksimal 500 karakter.');
      return;
    }
    this.clearFeedback();
    this.acknowledgementBusy.set(true);
    if (this.session.mode() === 'demo') {
      const successful = this.store.acknowledgeRental(
        this.session.user(),
        rental.id,
        this.acknowledgementNote,
      );
      if (successful) {
        this.rental.set(this.getDemoRental(rental.id));
        this.notice.set('Kesiapan dikonfirmasi. Buyer telah diberi tahu.');
      } else this.error.set('Kesiapan belum dapat dikonfirmasi.');
      this.acknowledgementBusy.set(false);
      return;
    }
    const request =
      rental.trackingMode === 'SIMULATED'
        ? this.rentalApi.acknowledge(
            rental.id,
            this.acknowledgementNote.trim(),
            this.trackingUnitIds()!,
          )
        : this.rentalApi.acknowledge(rental.id, this.acknowledgementNote.trim());
    request.subscribe({
      next: (updated) => {
        this.rental.set(updated);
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
    const rental = this.rental();
    if (
      !rental ||
      !this.canChangeVehicles() ||
      this.vehiclesBusy() ||
      !rental.bookingStartAt ||
      Date.parse(rental.bookingStartAt) <= Date.now()
    )
      return;
    this.clearFeedback();
    this.vehiclesBusy.set(true);
    this.rentalApi.acknowledge(rental.id, '', trackingUnitIds).subscribe({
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

  updateFulfillmentEvidence(evidence: FulfillmentEvidence[]): void {
    this.rental.update((rental) =>
      rental ? { ...rental, fulfillmentEvidence: evidence } : rental,
    );
  }

  requestAction(action: AdminOrderAction): void {
    if (
      (action === 'CANCEL' && !this.canCancel()) ||
      (action === 'COMPLETE' && !this.canComplete())
    ) {
      return;
    }

    this.confirmation.set(action);
    this.clearFeedback();
  }

  dismissConfirmation(): void {
    this.confirmation.set(null);
  }

  confirmAction(confirmation: AdminOrderActionConfirmation): void {
    const action = confirmation.action;
    const completionNote = confirmation.completionNote;
    if (this.confirmation() !== action || this.actionBusy()) return;
    if (action === 'COMPLETE' && !completionNote) return;

    this.confirmation.set(null);
    if (action === 'CANCEL') this.cancelRental(confirmation.reason);
    else this.completeRental(completionNote!);
  }

  private load(rentalId: string): void {
    this.loading.set(true);
    this.loadFailed.set(false);
    this.error.set(null);

    if (this.session.mode() === 'demo') {
      this.rental.set(this.getDemoRental(rentalId));
      if (!this.rental()) {
        this.error.set('Pesanan sewa tidak ditemukan atau bukan milik akun ini.');
      }
      this.loading.set(false);
      return;
    }

    this.rentalApi.getRental(rentalId).subscribe({
      next: (rental) => {
        this.rental.set(rental);
        this.loading.set(false);
      },
      error: (error) => {
        this.rental.set(null);
        this.loadFailed.set(true);
        this.error.set(error?.error?.message || 'Detail pesanan sewa belum dapat dimuat.');
        this.loading.set(false);
      },
    });
  }

  private cancelRental(reason?: string): void {
    const rental = this.rental();
    if (!rental || !this.canCancel()) return;

    this.actionBusy.set('CANCEL');
    this.clearFeedback();

    if (this.session.mode() === 'demo') {
      const successful = this.store.cancelRental(rental.id);
      if (successful) {
        this.rental.set(this.getDemoRental(rental.id));
        this.notice.set('Pesanan sewa berhasil dibatalkan.');
      } else {
        this.error.set('Pesanan sewa tidak dapat dibatalkan pada status saat ini.');
      }
      this.actionBusy.set(null);
      return;
    }

    this.operationsApi.cancelRental(rental.id, reason).subscribe({
      next: (updated) => {
        this.rental.set(updated);
        this.notice.set('Pesanan sewa berhasil dibatalkan.');
        this.actionBusy.set(null);
      },
      error: (error) => {
        this.error.set(error?.error?.message || 'Pesanan sewa belum dapat dibatalkan.');
        this.actionBusy.set(null);
      },
    });
  }

  private completeRental(completionNote: string): void {
    const rental = this.rental();
    if (!rental || !this.canComplete()) return;

    this.actionBusy.set('COMPLETE');
    this.clearFeedback();

    if (this.session.mode() === 'demo') {
      const successful = this.store.completeRentalOrder(
        this.session.user(),
        rental.id,
        completionNote,
      );
      if (successful) {
        this.rental.set(this.getDemoRental(rental.id));
        this.notice.set('Pemenuhan sewa berhasil ditandai selesai.');
      } else {
        this.error.set('Pesanan sewa belum dapat diselesaikan.');
      }
      this.actionBusy.set(null);
      return;
    }

    this.operationsApi.completeRental(rental.id, completionNote).subscribe({
      next: (updated) => {
        this.rental.set(updated);
        this.notice.set('Pemenuhan sewa berhasil ditandai selesai.');
        this.actionBusy.set(null);
      },
      error: (error) => {
        this.error.set(error?.error?.message || 'Pesanan sewa belum dapat diselesaikan.');
        this.actionBusy.set(null);
      },
    });
  }

  private refreshFromRealtime(rentalId: string, update: RealtimeOrderUpdate | null = null): void {
    const sequence = ++this.realtimeRefreshSequence;

    this.rentalApi.getRental(rentalId).subscribe({
      next: (rental) => {
        if (sequence !== this.realtimeRefreshSequence) return;

        this.rental.set(rental);
        if (update) this.notice.set(update.message);
        this.error.set(null);
      },
      error: () => {
        if (sequence !== this.realtimeRefreshSequence || !update) return;

        this.error.set('Perubahan realtime diterima, tetapi detail terbaru belum dapat dimuat.');
      },
    });
  }

  private getDemoRental(rentalId: string): RentalOrder | null {
    const rental = this.store.rentals().find((item) => item.id === rentalId);
    const userId = this.session.user().id;

    if (!rental || (!this.isAdmin() && rental.buyerId !== userId && rental.vendorId !== userId)) {
      return null;
    }

    const asset = this.store.assets().find((item) => item.id === rental.assetId);
    const availability = this.store
      .availabilities()
      .find((item) => item.id === rental.availabilityId);

    return {
      ...rental,
      asset: rental.asset || asset || null,
      availability: rental.availability || availability || null,
      buyer: rental.buyer || this.demoUser(rental.buyerId, 'BUYER'),
      vendor: rental.vendor || this.demoUser(rental.vendorId, 'VENDOR'),
    };
  }

  private demoUser(id: string, role: 'BUYER' | 'VENDOR'): RentalOrder['buyer'] {
    const names =
      role === 'BUYER'
        ? { name: 'Buyer Demo', email: 'buyer.demo@imaniprima.local' }
        : { name: 'Seller Demo', email: 'vendor.demo@imaniprima.local' };

    return {
      id,
      ...names,
      verificationStatus: 'VERIFIED',
    } satisfies Pick<User, 'id' | 'name' | 'email' | 'verificationStatus'>;
  }

  private buildTimeline(rental: RentalOrder | null): OrderTimelineEvent[] {
    if (!rental) return [];
    if (rental.timeline?.length) {
      return [...rental.timeline];
    }

    const events: OrderTimelineEvent[] = [
      this.syntheticEvent(
        rental,
        'created',
        'Booking dibuat',
        'Jadwal sewa berhasil dipesan.',
        rental.createdAt,
      ),
    ];

    if (rental.confirmedAt || ['CONFIRMED', 'COMPLETED'].includes(rental.status)) {
      events.push(
        this.syntheticEvent(
          rental,
          'confirmed',
          'Pembayaran dikonfirmasi',
          'Booking aktif dan jadwal telah dikunci untuk buyer.',
          rental.confirmedAt || rental.updatedAt || rental.createdAt,
        ),
      );
    }

    if (rental.completedAt || rental.status === 'COMPLETED') {
      events.push(
        this.syntheticEvent(
          rental,
          'completed',
          'Pemenuhan selesai',
          'Seller telah menyelesaikan layanan sesuai pesanan.',
          rental.completedAt || rental.updatedAt || rental.createdAt,
        ),
      );
    }

    if (rental.cancelledAt || rental.status === 'CANCELLED') {
      events.push(
        this.syntheticEvent(
          rental,
          'cancelled',
          'Booking dibatalkan',
          'Pesanan dihentikan sebelum proses pemenuhan.',
          rental.cancelledAt || rental.updatedAt || rental.createdAt,
        ),
      );
    }

    return events;
  }

  private syntheticEvent(
    rental: RentalOrder,
    suffix: string,
    title: string,
    message: string,
    occurredAt: string,
  ): OrderTimelineEvent {
    return {
      id: `${rental.id}-${suffix}`,
      targetType: 'RENTAL_ORDER',
      rentalOrderId: rental.id,
      eventType: suffix.toUpperCase(),
      title,
      message,
      occurredAt,
      createdAt: occurredAt,
    };
  }

  private clearFeedback(): void {
    this.notice.set(null);
    this.error.set(null);
  }
}
