import { Component, OnInit, computed, inject } from '@angular/core';
import { Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import {
  LucideBoxes,
  LucideBell,
  LucideClipboardList,
  LucideGavel,
  LucideHandshake,
  LucideLayoutDashboard,
  LucideLogOut,
  LucideRefreshCw,
  LucideShieldCheck,
  LucideUserRound,
  LucideWalletCards,
} from '@lucide/angular';

import { ApiClientService } from './core/api-client.service';
import { NotificationRealtimeService } from './core/notification-realtime.service';
import { SessionService } from './core/session.service';
import { WorkspaceStoreService } from './core/workspace-store.service';

@Component({
  selector: 'app-root',
  imports: [
    RouterOutlet,
    RouterLink,
    RouterLinkActive,
    LucideBoxes,
    LucideBell,
    LucideClipboardList,
    LucideGavel,
    LucideHandshake,
    LucideLayoutDashboard,
    LucideLogOut,
    LucideRefreshCw,
    LucideShieldCheck,
    LucideUserRound,
    LucideWalletCards,
  ],
  templateUrl: './app.html',
  styleUrl: './app.scss',
})
export class App implements OnInit {
  readonly session = inject(SessionService);
  readonly api = inject(ApiClientService);
  readonly notificationRealtime = inject(NotificationRealtimeService);
  readonly router = inject(Router);
  readonly store = inject(WorkspaceStoreService);

  readonly unreadNotifications = computed(() =>
    this.session.mode() === 'demo'
      ? this.store.unreadNotificationsForUser(this.session.user()).length
      : this.notificationRealtime.unreadCount(),
  );
  readonly sessionRoleLabel = computed(() => {
    if (this.session.hasRole('BUYER')) return 'Buyer';
    if (this.session.hasRole('VENDOR')) return 'Seller';
    if (this.session.hasRole('ADMIN')) return 'Administrator';
    return 'Guest';
  });
  readonly workspaceTitle = computed(() => {
    if (this.session.hasRole('BUYER')) return 'Marketplace Sewa & Layanan';
    if (this.session.hasRole('VENDOR')) return 'Seller Workspace';
    if (this.session.hasRole('ADMIN')) return 'Administrasi Marketplace';
    return 'Imani Marketplace';
  });
  readonly apiStatusLabel = computed(() => {
    const status = this.api.apiStatus();

    if (status === 'online') return 'Sistem online';
    if (status === 'offline') return 'Sistem offline';
    return 'Memeriksa sistem';
  });

  ngOnInit(): void {
    this.refreshHealth();
  }

  refreshHealth(): void {
    this.api.checkHealth();
  }

  resetSession(): void {
    this.session.logout().subscribe(() => this.router.navigate(['/auth']));
  }
}
