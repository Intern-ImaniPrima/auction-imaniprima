import { DOCUMENT } from '@angular/common';
import { DestroyRef, Injectable, InjectionToken, effect, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { filter, fromEvent } from 'rxjs';
import type { io, Socket } from 'socket.io-client';

import { environment } from '../../environments/environment';
import { ApiClientService } from './api-client.service';
import { ChatApiService } from './chat-api.service';
import { FinanceApiService } from './finance-api.service';
import { Notification } from './models';
import { NotificationApiService } from './notification-api.service';
import { SessionService } from './session.service';

export const NOTIFICATION_SOCKET_LOADER = new InjectionToken<() => Promise<typeof io>>(
  'Notification socket loader',
  {
    providedIn: 'root',
    factory: () => () => import('socket.io-client').then((client) => client.io),
  },
);

@Injectable({
  providedIn: 'root',
})
export class NotificationRealtimeService {
  private readonly api = inject(ApiClientService);
  private readonly notificationApi = inject(NotificationApiService);
  private readonly chatApi = inject(ChatApiService);
  private readonly finance = inject(FinanceApiService);
  private readonly session = inject(SessionService);
  private readonly loadSocket = inject(NOTIFICATION_SOCKET_LOADER);
  private readonly destroyRef = inject(DestroyRef);
  private socket: Socket | null = null;
  private activeToken: string | null = null;
  private activeUserId: string | null = null;
  private connectionRevision = 0;
  private unreadRevision = 0;
  private chatRevision = 0;
  private destroyed = false;

  readonly connected = signal(false);
  readonly chatChange = signal<{ conversationId: string; revision: number } | null>(null);
  readonly unreadCount = signal(0);
  readonly unreadChatCount = signal(0);
  readonly latestNotification = signal<Notification | null>(null);
  readonly latestReadNotification = signal<Notification | null>(null);
  readonly latestReadAll = signal<{ readAt: string; updatedCount: number } | null>(null);

  constructor() {
    const doc = inject(DOCUMENT);
    const chatPoll = setInterval(() => {
      if (doc.visibilityState !== 'hidden') this.refreshChatCount();
    }, 30000);
    fromEvent(doc, 'visibilitychange')
      .pipe(
        filter(() => doc.visibilityState !== 'hidden'),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe(() => {
        this.refreshUnreadCount();
        this.refreshChatCount();
      });
    this.destroyRef.onDestroy(() => {
      clearInterval(chatPoll);
      this.destroyed = true;
      this.disconnect();
    });
    effect(() => {
      const mode = this.session.mode();
      const userId = this.session.user().id;
      const token = this.api.getAccessToken();

      if (mode !== 'api' || !token || !userId || this.session.user().mfaEnrollmentRequired) {
        this.disconnect();
        this.unreadCount.set(0);
        this.unreadChatCount.set(0);
        this.clearLatestNotifications();
        return;
      }

      if (this.activeUserId !== userId) {
        this.unreadCount.set(0);
        this.unreadChatCount.set(0);
        this.clearLatestNotifications();
      }
      void this.connect(token, userId);
      this.refreshUnreadCount();
      this.refreshChatCount();
    });
  }

  refreshUnreadCount(): void {
    const token = this.api.getAccessToken();
    const userId = this.session.user().id;
    if (!token || !this.sessionMatches(token, userId) || this.destroyed) {
      return;
    }

    const revision = ++this.unreadRevision;
    const current = () =>
      !this.destroyed && revision === this.unreadRevision && this.sessionMatches(token, userId);
    this.notificationApi
      .listMyNotifications({ read: 'UNREAD', limit: 1 })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (result) => {
          if (current()) this.unreadCount.set(result.meta.total);
        },
        error: () => {
          // A failed refresh is not evidence that all notifications were read.
        },
      });
  }

  refreshChatCount(): void {
    const token = this.api.getAccessToken();
    const user = this.session.user();
    if (
      !token ||
      !this.sessionMatches(token, user.id) ||
      this.destroyed ||
      !user.roles.some((role) => role === 'BUYER' || role === 'VENDOR')
    )
      return;
    const revision = ++this.chatRevision;
    this.chatApi
      .unreadCount()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (result) => {
          if (revision === this.chatRevision && this.sessionMatches(token, user.id))
            this.unreadChatCount.set(result.unread);
        },
        error: () => {
          /* Keep the last known count during a temporary connection failure. */
        },
      });
  }

  private async connect(token: string, userId: string): Promise<void> {
    if (this.activeToken === token && this.activeUserId === userId) {
      return;
    }

    this.disconnect();
    this.activeToken = token;
    this.activeUserId = userId;
    const revision = this.connectionRevision;
    const current = () =>
      !this.destroyed && revision === this.connectionRevision && this.sessionMatches(token, userId);

    try {
      const createSocket = await this.loadSocket();
      // A delayed chunk must never connect a session that has already ended or changed.
      if (!current()) return;
      this.socket = createSocket(this.socketBaseUrl(), {
        auth: { token },
        transports: ['websocket'],
      });
      this.socket.on('connect', () => {
        if (current()) {
          this.connected.set(true);
          this.refreshUnreadCount();
          this.chatChange.set({ conversationId: '', revision: Date.now() });
          this.refreshChatCount();
        }
      });
      this.socket.on('chat:changed', (event: { conversationId: string }) => {
        if (current()) {
          this.chatChange.set({ conversationId: event.conversationId, revision: Date.now() });
          this.refreshChatCount();
        }
      });
      this.socket.on('disconnect', () => {
        if (current()) this.connected.set(false);
      });
      this.socket.on('notifications:new', (notification: Notification) => {
        if (!current()) return;
        if (
          // Completion may return a deposit; reread the balance instead of guessing the amount.
          [
            'PAYMENT_SUCCEEDED',
            'RENTAL_COMPLETED',
            'ORDER_COMPLETED',
            'RENTAL_CHANGE_ANSWERED',
          ].includes(notification.type)
        ) {
          this.finance.invalidateWallet();
        }
        this.latestNotification.set(notification);
        this.refreshUnreadCount();
      });
      this.socket.on('notifications:read', (notification: Notification) => {
        if (!current()) return;
        this.latestReadNotification.set(notification);
        this.refreshUnreadCount();
      });
      this.socket.on(
        'notifications:read-all',
        (payload: { readAt: string; updatedCount: number }) => {
          if (!current()) return;
          this.latestReadAll.set(payload);
          this.refreshUnreadCount();
        },
      );
    } catch {
      if (!current()) return;
      this.socket?.removeAllListeners();
      this.socket?.disconnect();
      this.socket = null;
      this.activeToken = null;
      this.activeUserId = null;
      this.connected.set(false);
    }
  }

  private disconnect(): void {
    this.connectionRevision++;
    this.unreadRevision++;
    this.chatRevision++;
    this.socket?.removeAllListeners();
    this.socket?.disconnect();
    this.socket = null;
    this.activeToken = null;
    this.activeUserId = null;
    this.connected.set(false);
  }

  private sessionMatches(token: string, userId: string): boolean {
    return (
      this.session.mode() === 'api' &&
      this.session.user().id === userId &&
      this.api.getAccessToken() === token &&
      !this.session.user().mfaEnrollmentRequired
    );
  }

  private clearLatestNotifications(): void {
    this.chatChange.set(null);
    this.latestNotification.set(null);
    this.latestReadNotification.set(null);
    this.latestReadAll.set(null);
  }

  private socketBaseUrl(): string {
    return new URL(environment.apiBaseUrl, window.location.origin).origin;
  }
}
