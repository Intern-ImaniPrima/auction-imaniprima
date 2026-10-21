import { Component, OnInit, computed, effect, inject, signal } from '@angular/core';
import {
  NavigationEnd,
  PRIMARY_OUTLET,
  Router,
  RouterLink,
  RouterLinkActive,
  RouterOutlet,
} from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { filter, map } from 'rxjs';
import {
  LucideActivity,
  LucideBadgeCheck,
  LucideBoxes,
  LucideBell,
  LucideClipboardList,
  LucideGavel,
  LucideHandshake,
  LucideLayoutDashboard,
  LucideLogOut,
  LucideMailCheck,
  LucideMessageCircle,
  LucideMonitor,
  LucideMoon,
  LucideSettings2,
  LucideShieldCheck,
  LucideSun,
  LucideUserRound,
  LucideWalletCards,
} from '@lucide/angular';

import { ApiClientService } from './core/api-client.service';
import { authReturnUrl } from './core/auth-return-url';
import { reportNavigationFailure } from './core/navigation-result';
import { Wallet } from './core/models';
import { NotificationRealtimeService } from './core/notification-realtime.service';
import { SessionService } from './core/session.service';
import { WorkspaceStoreService } from './core/workspace-store.service';
import { FinanceApiService } from './core/finance-api.service';
import { MobileNavigation } from './shared/mobile-navigation/mobile-navigation';
import { ThemePreference, ThemeService } from './core/theme.service';

const THEME_LABELS: Record<ThemePreference, string> = {
  system: 'Tema mengikuti sistem. Klik untuk tema terang',
  light: 'Tema terang. Klik untuk tema gelap',
  dark: 'Tema gelap. Klik untuk mengikuti sistem',
};

@Component({
  selector: 'app-root',
  imports: [
    RouterOutlet,
    RouterLink,
    RouterLinkActive,
    MobileNavigation,
    LucideActivity,
    LucideBadgeCheck,
    LucideBoxes,
    LucideBell,
    LucideClipboardList,
    LucideGavel,
    LucideHandshake,
    LucideLayoutDashboard,
    LucideLogOut,
    LucideMailCheck,
    LucideMessageCircle,
    LucideMonitor,
    LucideMoon,
    LucideSettings2,
    LucideSun,
    LucideShieldCheck,
    LucideUserRound,
    LucideWalletCards,
  ],
  templateUrl: './app.html',
  styleUrls: ['./app.scss', './app-mobile.scss'],
})
export class App implements OnInit {
  readonly theme = inject(ThemeService);
  readonly themeLabel = computed(() => THEME_LABELS[this.theme.preference()]);
  readonly session = inject(SessionService);
  readonly api = inject(ApiClientService);
  readonly notificationRealtime = inject(NotificationRealtimeService);
  readonly router = inject(Router);
  private readonly currentRoute = toSignal(
    this.router.events.pipe(
      filter((event): event is NavigationEnd => event instanceof NavigationEnd),
      map((event) => event.urlAfterRedirects),
    ),
    { initialValue: this.router.url },
  );
  readonly isAccountAccessRoute = computed(() => {
    const segments = this.router.parseUrl(this.currentRoute()).root.children[PRIMARY_OUTLET]
      ?.segments;
    return (
      segments?.length === 2 &&
      segments[0].path === 'auth' &&
      ['reset-password', 'verify-email'].includes(segments[1].path)
    );
  });
  readonly store = inject(WorkspaceStoreService);
  private readonly finance = inject(FinanceApiService);
  private readonly apiWallet = signal<Wallet | null>(null);
  private readonly apiWalletUnavailable = signal(false);
  readonly sessionError = signal<string | null>(null);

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

    const shared = this.finance.currentWallet();
    return shared?.userId === this.session.user().id ? shared : this.apiWallet();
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
    if (this.session.hasRole('VENDOR')) return 'Ruang kerja Seller';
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
    if (status === 'online') return 'API terhubung - lokal';
    if (status === 'offline') return 'Backend API tidak terhubung';
    return 'Memeriksa koneksi backend';
  });

  constructor() {
    effect(() => {
      if (this.api.authExpired()) this.navigateToAuth(true);
    });
    this.router.events.subscribe(() => this.revealActiveNav());

    effect((onCleanup) => {
      const mode = this.session.mode();
      const user = this.session.user();
      const buyerSession =
        mode === 'api' &&
        user.roles.includes('BUYER') &&
        !user.roles.includes('VENDOR') &&
        !user.roles.includes('ADMIN');

      if (!buyerSession) {
        this.apiWallet.set(null);
        this.apiWalletUnavailable.set(false);
        return;
      }

      this.finance.walletRevision();
      this.apiWalletUnavailable.set(false);
      this.apiWallet.set(null);
      const subscription = this.finance.getWallet().subscribe({
        next: (wallet) => {
          this.apiWallet.set(wallet);
          this.apiWalletUnavailable.set(false);
        },
        error: () => {
          this.apiWallet.set(null);
          this.apiWalletUnavailable.set(true);
        },
      });
      onCleanup(() => subscription.unsubscribe());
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
    this.sessionError.set(null);
    this.session.logout().subscribe({
      next: () => this.navigateToAuth(),
      error: () => this.sessionError.set('Logout belum berhasil. Periksa koneksi dan coba lagi.'),
    });
  }

  recoverSession(): void {
    const returnUrl = this.router.parseUrl(this.router.url).queryParams['returnUrl'];
    this.session.ensureRestored().subscribe((restored) => {
      if (!restored || !this.session.isActiveSession()) return;
      const target = this.session.user().mfaEnrollmentRequired
        ? this.session.homeRoute()
        : authReturnUrl(returnUrl, this.session.homeRoute());
      reportNavigationFailure(this.router.navigateByUrl(target), () => {
        this.sessionError.set('Sesi berhasil dipulihkan, tetapi halaman belum dapat dibuka.');
      });
    });
  }

  private scrollNav(): void {
    if (innerWidth > 560) return;

    const navigation = document.querySelector<HTMLElement>('.nav-list');
    const activeLink = navigation?.querySelector<HTMLElement>('a.active');
    if (!navigation || !activeLink) return;

    navigation.scrollLeft =
      activeLink.offsetLeft - (navigation.clientWidth - activeLink.offsetWidth) / 2;
  }

  private navigateToAuth(preserveDestination = false): void {
    const destination =
      this.router.getCurrentNavigation()?.extractedUrl?.toString() || this.router.url;
    if (preserveDestination && destination.startsWith('/auth')) return;
    reportNavigationFailure(
      preserveDestination && destination !== '/'
        ? this.router.navigate(['/auth'], { queryParams: { returnUrl: destination } })
        : this.router.navigate(['/auth']),
      () => {
        this.sessionError.set(
          'Halaman masuk belum dapat dibuka. Muat ulang halaman untuk melanjutkan.',
        );
      },
    );
  }
}
