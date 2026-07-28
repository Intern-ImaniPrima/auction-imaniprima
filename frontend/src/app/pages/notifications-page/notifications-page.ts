import { DatePipe } from '@angular/common';
import { Component, OnInit, computed, effect, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { LucideBellRing, LucideCheck, LucideCheckCheck, LucideCircle, LucideRefreshCw } from '@lucide/angular';

import { Notification, NotificationReadFilter } from '../../core/models';
import { NotificationApiService } from '../../core/notification-api.service';
import { NotificationRealtimeService } from '../../core/notification-realtime.service';
import { SessionService } from '../../core/session.service';
import { WorkspaceStoreService } from '../../core/workspace-store.service';

@Component({
  selector: 'app-notifications-page',
  imports: [DatePipe, RouterLink, LucideBellRing, LucideCheck, LucideCheckCheck, LucideCircle, LucideRefreshCw],
  templateUrl: './notifications-page.html',
  styleUrl: './notifications-page.scss'
})
export class NotificationsPage implements OnInit {
  private readonly notificationApi = inject(NotificationApiService);
  private readonly notificationRealtime = inject(NotificationRealtimeService);
  readonly session = inject(SessionService);
  readonly store = inject(WorkspaceStoreService);

  readonly apiNotifications = signal<Notification[]>([]);
  readonly readFilter = signal<NotificationReadFilter>('ALL');
  readonly loading = signal(false);
  readonly actionBusy = signal(false);
  readonly notice = signal<string | null>(null);
  readonly error = signal<string | null>(null);

  readonly notifications = computed(() =>
    this.session.mode() === 'demo' ? this.store.notificationsForUser(this.session.user()) : this.apiNotifications()
  );
  readonly unreadCount = computed(() => this.notifications().filter((notification) => !notification.readAt).length);
  readonly readCount = computed(() => this.notifications().filter((notification) => notification.readAt).length);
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
        items.map((item) => (item.id === notification.id ? notification : item))
      );
    });

    effect(() => {
      const payload = this.notificationRealtime.latestReadAll();

      if (!payload || this.session.mode() !== 'api') {
        return;
      }

      this.apiNotifications.update((items) =>
        items.map((item) => (item.readAt ? item : { ...item, readAt: payload.readAt }))
      );
    });
  }

  ngOnInit(): void {
    this.load();
  }

  load(): void {
    this.notice.set(null);
    this.error.set(null);

    if (this.session.mode() === 'demo') {
      return;
    }

    this.loading.set(true);
    this.notificationApi.listMyNotifications({ limit: 50 }).subscribe({
      next: (result) => {
        this.apiNotifications.set(result.items);
        this.loading.set(false);
      },
      error: () => {
        this.error.set('Notifications could not be loaded from API.');
        this.loading.set(false);
      }
    });
  }

  setFilter(filter: NotificationReadFilter): void {
    this.readFilter.set(filter);
  }

  markRead(notification: Notification): void {
    if (notification.readAt || this.actionBusy()) {
      return;
    }

    if (this.session.mode() === 'demo') {
      this.store.markNotificationRead(this.session.user(), notification.id);
      this.notice.set('Demo notification marked as read.');
      return;
    }

    this.actionBusy.set(true);
    this.notice.set(null);
    this.error.set(null);
    this.notificationApi.markRead(notification.id).subscribe({
      next: (updatedNotification) => {
        this.apiNotifications.update((items) =>
          items.map((item) => (item.id === updatedNotification.id ? updatedNotification : item))
        );
        this.notificationRealtime.refreshUnreadCount();
        this.notice.set('Notification marked as read.');
        this.actionBusy.set(false);
      },
      error: () => {
        this.error.set('Notification could not be marked as read.');
        this.actionBusy.set(false);
      }
    });
  }

  markAllRead(): void {
    if (this.actionBusy() || this.unreadCount() === 0) {
      return;
    }

    if (this.session.mode() === 'demo') {
      const updatedCount = this.store.markAllNotificationsRead(this.session.user());
      this.notice.set(`${updatedCount} demo notifications marked as read.`);
      return;
    }

    this.actionBusy.set(true);
    this.notice.set(null);
    this.error.set(null);
    this.notificationApi.markAllRead().subscribe({
      next: (result) => {
        this.notice.set(`${result.updatedCount} notifications marked as read.`);
        this.actionBusy.set(false);
        this.notificationRealtime.refreshUnreadCount();
        this.load();
      },
      error: () => {
        this.error.set('Notifications could not be marked as read.');
        this.actionBusy.set(false);
      }
    });
  }

  referenceLink(notification: Notification): string {
    if (notification.referenceType === 'TOP_UP' || notification.type === 'PAYMENT_SUCCEEDED') {
      return '/finance';
    }

    if (
      notification.referenceType === 'AUCTION' ||
      notification.referenceType === 'BID' ||
      notification.type.startsWith('BID_') ||
      notification.type.startsWith('AUCTION_')
    ) {
      return '/auctions';
    }

    if (notification.referenceType === 'VERIFICATION_REQUEST' || notification.type.startsWith('VERIFICATION_')) {
      return '/verifications';
    }

    if (
      notification.referenceType === 'RENTAL_ORDER' ||
      notification.referenceType === 'FORWARD_AUCTION' ||
      notification.referenceType === 'REVERSE_AUCTION' ||
      notification.type.startsWith('ORDER_') ||
      notification.type.startsWith('RENTAL_')
    ) {
      return '/orders';
    }

    return '/dashboard';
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
    return type.replaceAll('_', ' ');
  }
}
