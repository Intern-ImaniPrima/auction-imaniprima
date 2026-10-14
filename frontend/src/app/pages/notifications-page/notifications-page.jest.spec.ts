import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { of, throwError } from 'rxjs';

import { Notification, User } from '../../core/models';
import { NotificationApiService } from '../../core/notification-api.service';
import { NotificationRealtimeService } from '../../core/notification-realtime.service';
import { SessionService } from '../../core/session.service';
import { WorkspaceStoreService } from '../../core/workspace-store.service';
import { NotificationsPage } from './notifications-page';

const BUYER: User = {
  id: 'buyer-1',
  name: 'Buyer Satu',
  email: 'buyer@example.test',
  verificationStatus: 'VERIFIED',
  status: 'ACTIVE',
  roles: ['BUYER'],
};

const RENTAL_NOTIFICATION: Notification = {
  id: 'notification-1',
  userId: BUYER.id,
  type: 'PAYMENT_SUCCEEDED',
  title: 'Pembayaran berhasil',
  message: 'Pembayaran rental berhasil.',
  referenceType: 'RENTAL_ORDER',
  referenceId: 'rental-1',
  readAt: null,
  createdAt: '2026-07-27T08:00:00.000Z',
};

function pageResult(items: Notification[]) {
  return {
    items,
    meta: { page: 1, limit: 50, total: items.length, totalPages: items.length ? 1 : 0 },
  };
}

async function render(
  markReadResult = of({
    ...RENTAL_NOTIFICATION,
    readAt: '2026-07-27T08:05:00.000Z',
  }),
) {
  const notificationApi = {
    listMyNotifications: jest.fn<NotificationApiService['listMyNotifications']>(),
    markRead: jest.fn<NotificationApiService['markRead']>(),
    markAllRead: jest.fn<NotificationApiService['markAllRead']>(),
  };
  notificationApi.listMyNotifications.mockReturnValue(of(pageResult([RENTAL_NOTIFICATION])));
  notificationApi.markRead.mockReturnValue(markReadResult);

  const realtime = {
    latestNotification: signal<Notification | null>(null),
    latestReadNotification: signal<Notification | null>(null),
    latestReadAll: signal<{ readAt: string; updatedCount: number } | null>(null),
    refreshUnreadCount: jest.fn().mockName('refreshUnreadCount'),
  };
  const session = {
    mode: signal<'api'>('api'),
    user: signal(BUYER),
  };

  await TestBed.configureTestingModule({
    imports: [NotificationsPage],
    providers: [
      provideRouter([]),
      { provide: NotificationApiService, useValue: notificationApi },
      { provide: NotificationRealtimeService, useValue: realtime },
      { provide: SessionService, useValue: session },
      { provide: WorkspaceStoreService, useValue: {} },
    ],
  }).compileComponents();

  const router = TestBed.inject(Router);
  const navigateByUrl = jest.spyOn(router, 'navigateByUrl').mockReset().mockResolvedValue(true);
  const fixture = TestBed.createComponent(NotificationsPage);
  fixture.detectChanges();

  return { fixture, navigateByUrl, notificationApi, realtime };
}

describe('NotificationsPage', () => {
  afterEach(() => {
    TestBed.resetTestingModule();
  });

  it('marks an unread notification before opening the referenced rental detail', async () => {
    const { fixture, navigateByUrl, notificationApi, realtime } = await render();
    const component = fixture.componentInstance;

    component.openNotification(RENTAL_NOTIFICATION);

    expect(notificationApi.markRead).toHaveBeenCalledTimes(1);
    expect(notificationApi.markRead).toHaveBeenCalledWith(RENTAL_NOTIFICATION.id);
    expect(component.apiNotifications()[0].readAt).toBe('2026-07-27T08:05:00.000Z');
    expect(realtime.refreshUnreadCount).toHaveBeenCalled();
    expect(navigateByUrl).toHaveBeenCalledTimes(1);
    expect(navigateByUrl).toHaveBeenCalledWith('/orders/rentals/rental-1');
  });

  it('opens an already-read notification without calling the read endpoint again', async () => {
    const { fixture, navigateByUrl, notificationApi } = await render();
    const notification = {
      ...RENTAL_NOTIFICATION,
      readAt: '2026-07-27T08:05:00.000Z',
    };

    fixture.componentInstance.openNotification(notification);

    expect(notificationApi.markRead).not.toHaveBeenCalled();
    expect(navigateByUrl).toHaveBeenCalledTimes(1);
    expect(navigateByUrl).toHaveBeenCalledWith('/orders/rentals/rental-1');
  });

  it('keeps the user in the notification center when marking as read fails', async () => {
    const { fixture, navigateByUrl } = await render(throwError(() => new Error('API unavailable')));
    const component = fixture.componentInstance;

    component.openNotification(RENTAL_NOTIFICATION);

    expect(navigateByUrl).not.toHaveBeenCalled();
    expect(component.error()).toBe('Notifikasi tidak dapat ditandai sudah dibaca.');
    expect(component.actionBusy()).toBe(false);
  });

  it('separates an API load failure from an empty inbox and supports retry', async () => {
    const { fixture, notificationApi } = await render();
    const component = fixture.componentInstance;
    notificationApi.listMyNotifications.mockReturnValue(
      throwError(() => new Error('Notification API unavailable')),
    );

    component.load();
    fixture.detectChanges();

    expect(component.loadFailed()).toBe(true);
    expect(fixture.nativeElement.querySelector('.inbox-recovery')?.textContent).toContain(
      'Notifikasi belum dapat dimuat',
    );
    expect(fixture.nativeElement.querySelector('.empty-inbox')).toBeNull();

    notificationApi.listMyNotifications.mockReturnValue(of(pageResult([])));
    const retryButton = fixture.nativeElement.querySelector(
      '.inbox-recovery button',
    ) as HTMLButtonElement | null;
    retryButton?.click();
    fixture.detectChanges();

    expect(component.loadFailed()).toBe(false);
    expect(fixture.nativeElement.querySelector('.inbox-recovery')).toBeNull();
    expect(fixture.nativeElement.querySelector('.empty-inbox')).not.toBeNull();
  });
});
