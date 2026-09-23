import { Component, OnInit, computed, effect, inject, signal } from '@angular/core';
import { Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import {
  LucideBoxes,
  LucideBell,
  LucideClipboardList,
  LucideGavel,
  LucideHandshake,
  LucideLayoutDashboard,
  LucideLogOut,
  LucideMailCheck,
  LucideRefreshCw,
  LucideSettings2,
  LucideShieldCheck,
  LucideUserRound,
  LucideWalletCards,
} from '@lucide/angular';

import { ApiClientService } from './core/api-client.service';
import { Wallet } from './core/models';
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
    LucideMailCheck,
    LucideRefreshCw,
    LucideSettings2,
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
  private readonly apiWallet = signal<Wallet | null>(null);
  private readonly apiWalletUnavailable = signal(false);
  private walletLoadKey: string | null = null;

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
  readonly isBuyerMarketplace = computed(
    () =>
      this.session.hasRole('BUYER') &&
      !this.session.hasRole('VENDOR') &&
      !this.session.hasRole('ADMIN'),
  );
  readonly buyerWallet = computed(() => {
    if (!this.isBuyerMarketplace()) return null;

    if (this.session.mode() === 'demo') {
      return (
        this.store.wallets().find((wallet) => wallet.userId === this.session.user().id) || null
      );
    }

    return this.apiWallet();
  });
  readonly buyerWalletLabel = computed(() => {
    const wallet = this.buyerWallet();
    if (!wallet) {
      if (this.session.mode() !== 'api') return 'Rp 0';
      return this.apiWalletUnavailable() ? 'Tidak tersedia' : 'Memuat...';
    }

    const currency = wallet.currency === 'IDR' ? 'Rp' : wallet.currency;
    return `${currency} ${new Intl.NumberFormat('id-ID', { maximumFractionDigits: 0 }).format(
      wallet.balance,
    )}`;
  });
  readonly buyerInitials = computed(() => {
    const words = this.session.user().name.trim().split(/\s+/).filter(Boolean);

    return (
      words.length > 1 ? `${words[0][0]}${words[1][0]}` : words[0]?.slice(0, 2) || 'B'
    ).toUpperCase();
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
  readonly buyerSystemContextLabel = computed(() => {
    if (this.session.mode() === 'demo') return 'Mode demo - data lokal';

    const status = this.api.apiStatus();
    if (status === 'online') return 'Backend API terhubung - lingkungan lokal';
    if (status === 'offline') return 'Backend API tidak terhubung';
    return 'Memeriksa koneksi backend';
  });

  constructor() {
    this.router.events.subscribe(() => this.revealActiveNav());

    effect(() => {
      const mode = this.session.mode();
      const user = this.session.user();
      const buyerSession =
        mode === 'api' &&
        user.roles.includes('BUYER') &&
        !user.roles.includes('VENDOR') &&
        !user.roles.includes('ADMIN');

      if (!buyerSession) {
        this.walletLoadKey = null;
        this.apiWallet.set(null);
        this.apiWalletUnavailable.set(false);
        return;
      }

      const loadKey = `${mode}:${user.id}`;
      if (this.walletLoadKey === loadKey) return;

      this.walletLoadKey = loadKey;
      this.apiWalletUnavailable.set(false);
      this.api.get<Wallet>('/wallet/me').subscribe({
        next: (wallet) => {
          this.apiWallet.set(wallet);
          this.apiWalletUnavailable.set(false);
        },
        error: () => {
          this.apiWallet.set(null);
          this.apiWalletUnavailable.set(true);
        },
      });
    });
  }

  ngOnInit(): void {
    this.refreshHealth();
    this.revealActiveNav();
  }

  revealActiveNav(): void {
    setTimeout(() => this.scrollNav(), 50);
  }

  refreshHealth(): void {
    this.api.checkHealth();
  }

  resetSession(): void {
    this.session.logout().subscribe(() => this.router.navigate(['/auth']));
  }

  private scrollNav(): void {
    if (innerWidth > 560) return;

    const navigation = document.querySelector<HTMLElement>('.nav-list');
    const activeLink = navigation?.querySelector<HTMLElement>('a.active');
    if (!navigation || !activeLink) return;

    navigation.scrollLeft =
      activeLink.offsetLeft - (navigation.clientWidth - activeLink.offsetWidth) / 2;
  }
}
