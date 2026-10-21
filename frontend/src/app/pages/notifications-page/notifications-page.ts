import { DatePipe } from '@angular/common';
import {
  Component,
  DestroyRef,
  OnInit,
  computed,
  effect,
  inject,
  signal,
  untracked,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Subscription } from 'rxjs';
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
  LucideChevronLeft,
  LucideChevronRight,
} from '@lucide/angular';

import { Notification, NotificationReadFilter } from '../../core/models';
import { NotificationApiService } from '../../core/notification-api.service';
import { notificationDestination } from '../../core/notification-destination';
import { NotificationRealtimeService } from '../../core/notification-realtime.service';
import { SessionService } from '../../core/session.service';
import { WorkspaceStoreService } from '../../core/workspace-store.service';
import { NotificationTextPipe } from '../../shared/notification-text.pipe';

@Component({
  selector: 'app-notifications-page',
  imports: [
    NotificationTextPipe,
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
    LucideChevronLeft,
    LucideChevronRight,
  ],
  templateUrl: './notifications-page.html',
  styleUrls: ['./notifications-page.scss', './notifications-seller-clean.scss'],
})
export class NotificationsPage implements OnInit {
  private readonly notificationApi = inject(NotificationApiService);
  private readonly notificationRealtime = inject(NotificationRealtimeService);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);
  private request: Subscription | null = null;
  readonly session = inject(SessionService);
  readonly store = inject(WorkspaceStoreService);

  readonly apiNotifications = signal<Notification[]>([]);
  readonly readFilter = signal<NotificationReadFilter>('ALL');
  readonly loading = signal(false);
  readonly loadFailed = signal(false);
  readonly actionBusy = signal(false);
  readonly notice = signal<string | null>(null);
  readonly error = signal<string | null>(null);
  readonly page = signal(1);
  readonly totalPages = signal(1);
  readonly filteredTotal = signal(0);
  readonly counts = signal({ all: 0, unread: 0, read: 0 });
  readonly totalCount = computed(() =>
    this.session.mode() === 'demo' ? this.notifications().length : this.counts().all,
  );

  readonly notifications = computed(() =>
    this.session.mode() === 'demo'
      ? this.store.notificationsForUser(this.session.user())
      : this.apiNotifications(),
  );
  readonly unreadCount = computed(() =>
    this.session.mode() === 'demo'
      ? this.notifications().filter((notification) => !notification.readAt).length
      : this.counts().unread,
  );
  readonly readCount = computed(() =>
    this.session.mode() === 'demo'
      ? this.notifications().filter((notification) => notification.readAt).length
      : this.counts().read,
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

      untracked(() => this.load(this.page()));
    });

    effect(() => {
      const notification = this.notificationRealtime.latestReadNotification();

      if (!notification || this.session.mode() !== 'api') {
        return;
      }

      untracked(() => this.load(this.page()));
    });

    effect(() => {
      const payload = this.notificationRealtime.latestReadAll();

      if (!payload || this.session.mode() !== 'api') {
        return;
      }

      untracked(() => this.load(this.page()));
    });
  }

  ngOnInit(): void {
    this.load();
  }

  load(page = 1): void {
    this.notice.set(null);
    this.error.set(null);
    this.loadFailed.set(false);

    if (this.session.mode() === 'demo') {
      return;
    }

    this.loading.set(true);
    this.page.set(page);
    this.request?.unsubscribe();
    this.request = this.notificationApi
      .listMyNotifications({ limit: 20, page, read: this.readFilter() })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (result) => {
          if (page > Math.max(1, result.meta.totalPages)) {
            this.load(Math.max(1, result.meta.totalPages));
            return;
          }
          this.apiNotifications.set(result.items);
          this.totalPages.set(Math.max(1, result.meta.totalPages));
          this.filteredTotal.set(result.meta.total);
          this.counts.set(
            result.counts || {
              all: result.meta.total,
              unread: result.items.filter((item) => !item.readAt).length,
              read: result.items.filter((item) => item.readAt).length,
            },
          );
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
    if (this.session.mode() === 'api') this.load();
  }

  turnPage(page: number): void {
    if (!this.loading() && page >= 1 && page <= this.totalPages()) this.load(page);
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
        this.load(this.page());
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
      ORDER_ACKNOWLEDGED: 'Pesanan',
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
