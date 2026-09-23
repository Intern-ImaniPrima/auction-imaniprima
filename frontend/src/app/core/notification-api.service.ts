import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';

import { Notification, NotificationReadFilter, NotificationType, PageResult } from './models';
import { ApiClientService } from './api-client.service';

@Injectable({
  providedIn: 'root',
})
export class NotificationApiService {
  private readonly api = inject(ApiClientService);

  listMyNotifications(
    options: { read?: NotificationReadFilter; type?: NotificationType; limit?: number } = {},
  ): Observable<PageResult<Notification>> {
    const params = new URLSearchParams();

    params.set('read', options.read || 'ALL');
    params.set('limit', String(options.limit || 50));

    if (options.type) {
      params.set('type', options.type);
    }

    return this.api.get<PageResult<Notification>>(`/notifications/me?${params.toString()}`);
  }

  markRead(id: string): Observable<Notification> {
    return this.api.patch<Notification>(`/notifications/${id}/read`);
  }

  markAllRead(): Observable<{ updatedCount: number }> {
    return this.api.patch<{ updatedCount: number }>('/notifications/read-all');
  }
}
