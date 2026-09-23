import { Injectable, effect, inject, signal } from '@angular/core';
import { io, Socket } from 'socket.io-client';

import { environment } from '../../environments/environment';
import { ApiClientService } from './api-client.service';
import { Notification } from './models';
import { NotificationApiService } from './notification-api.service';
import { SessionService } from './session.service';

@Injectable({
  providedIn: 'root',
})
export class NotificationRealtimeService {
  private readonly api = inject(ApiClientService);
  private readonly notificationApi = inject(NotificationApiService);
  private readonly session = inject(SessionService);
  private socket: Socket | null = null;
  private activeToken: string | null = null;

  readonly connected = signal(false);
  readonly unreadCount = signal(0);
  readonly latestNotification = signal<Notification | null>(null);
  readonly latestReadNotification = signal<Notification | null>(null);
  readonly latestReadAll = signal<{ readAt: string; updatedCount: number } | null>(null);

  constructor() {
    effect(() => {
      const mode = this.session.mode();
      const userId = this.session.user().id;
      const token = this.api.getAccessToken();

      if (mode !== 'api' || !token || !userId) {
        this.disconnect();
        this.unreadCount.set(0);
        return;
      }

      this.connect(token);
      this.refreshUnreadCount();
    });
  }

  refreshUnreadCount(): void {
    if (this.session.mode() !== 'api') {
      return;
    }

    this.notificationApi.listMyNotifications({ read: 'UNREAD', limit: 1 }).subscribe({
      next: (result) => this.unreadCount.set(result.meta.total),
      error: () => this.unreadCount.set(0),
    });
  }

  private connect(token: string): void {
    if (this.socket?.connected && this.activeToken === token) {
      return;
    }

    this.disconnect();
    this.activeToken = token;

    this.socket = io(this.socketBaseUrl(), {
      auth: {
        token,
      },
      transports: ['websocket'],
    });

    this.socket.on('connect', () => this.connected.set(true));
    this.socket.on('disconnect', () => this.connected.set(false));
    this.socket.on('notifications:new', (notification: Notification) => {
      this.latestNotification.set(notification);
      this.unreadCount.update((count) => count + 1);
    });
    this.socket.on('notifications:read', (notification: Notification) => {
      this.latestReadNotification.set(notification);
      this.unreadCount.update((count) => Math.max(0, count - 1));
    });
    this.socket.on(
      'notifications:read-all',
      (payload: { readAt: string; updatedCount: number }) => {
        this.latestReadAll.set(payload);
        this.unreadCount.set(0);
      },
    );
  }

  private disconnect(): void {
    if (!this.socket) {
      return;
    }

    this.socket.disconnect();
    this.socket = null;
    this.activeToken = null;
    this.connected.set(false);
  }

  private socketBaseUrl(): string {
    return new URL(environment.apiBaseUrl).origin;
  }
}
