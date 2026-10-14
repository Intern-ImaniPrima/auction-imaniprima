import { DatePipe } from '@angular/common';
import { Component, OnInit, computed, effect, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import {
  LucideArrowRight,
  LucideBellRing,
  LucideCalendarCheck2,
  LucideCheck,
  LucideCheckCheck,
  LucideGavel,
  LucideRefreshCw,
  LucideShieldCheck,
  LucideWalletCards,
} from '@lucide/angular';

import { Notification, NotificationReadFilter } from '../../core/models';
import { NotificationApiService } from '../../core/notification-api.service';
import { notificationDestination } from '../../core/notification-destination';
import { NotificationRealtimeService } from '../../core/notification-realtime.service';
import { SessionService } from '../../core/session.service';
import { WorkspaceStoreService } from '../../core/workspace-store.service';

@Component({
  selector: 'app-notifications-page',
  imports: [
    DatePipe,
    LucideArrowRight,
    LucideBellRing,
    LucideCalendarCheck2,
    LucideCheck,
    LucideCheckCheck,
    LucideGavel,
    LucideRefreshCw,
    LucideShieldCheck,
    LucideWalletCards,
  ],
  templateUrl: './notifications-page.html',
  styleUrls: ['./notifications-page.scss', './notifications-seller-clean.scss'],
})
export class NotificationsPage implements OnInit {
  private readonly notificationApi = inject(NotificationApiService);
  private readonly notificationRealtime = inject(NotificationRealtimeService);
  private readonly router = inject(Router);
  readonly session = inject(SessionService);
  readonly store = inject(WorkspaceStoreService);

  readonly apiNotifications = signal<Notification[]>([]);
  readonly readFilter = signal<NotificationReadFilter>('ALL');
  readonly loading = signal(false);
  readonly loadFailed = signal(false);
  readonly actionBusy = signal(false);
  readonly notice = signal<string | null>(null);
  readonly error = signal<string | null>(null);

  readonly notifications = computed(() =>
    this.session.mode() === 'demo'
      ? this.store.notificationsForUser(this.session.user())
      : this.apiNotifications(),
  );
  readonly unreadCount = computed(
    () => this.notifications().filter((notification) => !notification.readAt).length,
  );
  readonly readCount = computed(
    () => this.notifications().filter((notification) => notification.readAt).length,
  );
  readonly filteredNotifications = computed(() => {
    const filter = this.readFilter();

    if (filter === 'UNREAD') {
      return this.notifications().filter((notification) => !notification.readAt);
    }

    if (filter === 'READ') {
      return this.notifications().filter((notification) => notification.readAt);
    }

    return this.notifications();
  });

  constructor() {
    effect(() => {
      const notification = this.notificationRealtime.latestNotification();

      if (!notification || this.session.mode() !== 'api') {
        return;
      }

      this.apiNotifications.update((items) => {
        if (items.some((item) => item.id === notification.id)) {
          return items;
        }

        return [notification, ...items];
      });
    });

    effect(() => {
      const notification = this.notificationRealtime.latestReadNotification();

      if (!notification || this.session.mode() !== 'api') {
        return;
      }

      this.apiNotifications.update((items) =>
        items.map((item) => (item.id === notification.id ? notification : item)),
      );
    });

    effect(() => {
      const payload = this.notificationRealtime.latestReadAll();

      if (!payload || this.session.mode() !== 'api') {
        return;
      }

      this.apiNotifications.update((items) =>
        items.map((item) => (item.readAt ? item : { ...item, readAt: payload.readAt })),
      );
    });
  }

  ngOnInit(): void {
    this.load();
  }

  load(): void {
    this.notice.set(null);
    this.error.set(null);
    this.loadFailed.set(false);

    if (this.session.mode() === 'demo') {
      return;
    }

    this.loading.set(true);
    this.notificationApi.listMyNotifications({ limit: 50 }).subscribe({
      next: (result) => {
        this.apiNotifications.set(result.items);
        this.loadFailed.set(false);
        this.loading.set(false);
      },
      error: () => {
        this.loadFailed.set(true);
        this.error.set('Notifikasi tidak dapat dimuat dari API.');
        this.loading.set(false);
      },
    });
  }

  setFilter(filter: NotificationReadFilter): void {
    this.readFilter.set(filter);
  }

  markRead(notification: Notification): void {
    this.markNotificationRead(notification);
  }

  openNotification(notification: Notification): void {
    const destination = this.referenceLink(notification);

    if (notification.readAt) {
      void this.router.navigateByUrl(destination);
      return;
    }

    this.markNotificationRead(notification, () => {
      void this.router.navigateByUrl(destination);
    });
  }

  private markNotificationRead(notification: Notification, onSuccess?: () => void): void {
    if (notification.readAt || this.actionBusy()) {
      return;
    }

    if (this.session.mode() === 'demo') {
      this.store.markNotificationRead(this.session.user(), notification.id);
      this.notice.set('Notifikasi demo ditandai sudah dibaca.');
      onSuccess?.();
      return;
    }

    this.actionBusy.set(true);
    this.notice.set(null);
    this.error.set(null);
    this.notificationApi.markRead(notification.id).subscribe({
      next: (updatedNotification) => {
        this.apiNotifications.update((items) =>
          items.map((item) => (item.id === updatedNotification.id ? updatedNotification : item)),
        );
        this.notificationRealtime.refreshUnreadCount();
        this.notice.set('Notifikasi ditandai sudah dibaca.');
        this.actionBusy.set(false);
        onSuccess?.();
      },
      error: () => {
        this.error.set('Notifikasi tidak dapat ditandai sudah dibaca.');
        this.actionBusy.set(false);
      },
    });
  }

  markAllRead(): void {
    if (this.actionBusy() || this.unreadCount() === 0) {
      return;
    }

    if (this.session.mode() === 'demo') {
      const updatedCount = this.store.markAllNotificationsRead(this.session.user());
      this.notice.set(`${updatedCount} notifikasi demo ditandai sudah dibaca.`);
      return;
    }

    this.actionBusy.set(true);
    this.notice.set(null);
    this.error.set(null);
    this.notificationApi.markAllRead().subscribe({
      next: (result) => {
        this.actionBusy.set(false);
        this.notificationRealtime.refreshUnreadCount();
        this.load();
        this.notice.set(`${result.updatedCount} notifikasi ditandai sudah dibaca.`);
      },
      error: () => {
        this.error.set('Notifikasi tidak dapat ditandai sudah dibaca.');
        this.actionBusy.set(false);
      },
    });
  }

  referenceLink(notification: Notification): string {
    return notificationDestination(notification);
  }

  statusClass(notification: Notification): string {
    if (notification.type.includes('CANCELLED')) {
      return 'stop';
    }

    if (notification.readAt) {
      return 'ok';
    }

    return 'wait';
  }

  typeLabel(type: string): string {
    const labels: Record<string, string> = {
      WALLET_TOP_UP: 'Wallet',
      PAYMENT_SUCCEEDED: 'Pembayaran',
      PAYMENT_FAILED: 'Pembayaran',
      RENTAL_CREATED: 'Sewa langsung',
      RENTAL_CONFIRMED: 'Sewa langsung',
      RENTAL_CANCELLED: 'Sewa langsung',
      RENTAL_COMPLETED: 'Sewa langsung',
      RENTAL_ACKNOWLEDGED: 'Sewa langsung',
      AUCTION_OPENED: 'Lelang balik',
      AUCTION_CLOSED: 'Lelang balik',
      AUCTION_WINNER_SELECTED: 'Lelang balik',
      BID_SUBMITTED: 'Penawaran',
      BID_SELECTED: 'Penawaran',
      BID_WITHDRAWN: 'Penawaran',
      ORDER_CANCELLED: 'Pesanan',
      ORDER_COMPLETED: 'Pesanan',
      VERIFICATION_SUBMITTED: 'Verifikasi',
      VERIFICATION_APPROVED: 'Verifikasi',
      VERIFICATION_REJECTED: 'Verifikasi',
      LISTING_APPROVED: 'Listing',
      LISTING_REJECTED: 'Listing',
      FULFILLMENT_EVIDENCE_ADDED: 'Bukti pemenuhan',
    };
    return labels[type] || 'Aktivitas akun';
  }

  notificationKind(
    notification: Notification,
  ): 'wallet' | 'rental' | 'auction' | 'verification' | 'general' {
    const source = `${notification.type} ${notification.referenceType || ''}`;

    if (/WALLET|PAYMENT|TOP_UP/.test(source)) return 'wallet';
    if (/RENTAL/.test(source)) return 'rental';
    if (/AUCTION|BID|SERVICE_REQUEST/.test(source)) return 'auction';
    if (/VERIFICATION|KYC|KYB/.test(source)) return 'verification';

    return 'general';
  }
}
