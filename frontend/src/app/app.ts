import { Component, OnInit, computed, effect, inject, signal } from '@angular/core';
import { formatMoney } from './shared/money.pipe';
import { ViewportScroller } from '@angular/common';
import {
  NavigationEnd,
  NavigationStart,
  PRIMARY_OUTLET,
  Router,
  RouterLink,
  RouterLinkActive,
  RouterOutlet,
} from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { filter, map } from 'rxjs';
import { ShellIcon } from './shared/shell-icon/shell-icon';

import { ApiClientService } from './core/api-client.service';
import { authReturnUrl } from './core/auth-return-url';
import { reportNavigationFailure } from './core/navigation-result';
import { Wallet } from './core/models';
import { NotificationRealtimeService } from './core/notification-realtime.service';
import { SessionService } from './core/session.service';
import { FinanceApiService } from './core/finance-api.service';
import { CategoryMenu } from './shared/category-menu/category-menu';
import { MobileNavigation } from './shared/mobile-navigation/mobile-navigation';
import { SiteFooter } from './shared/site-footer/site-footer';
import { ThemeService } from './core/theme.service';
import { UnsavedChangesService } from './core/unsaved-changes.service';
import { UnsavedChangesDialog } from './shared/unsaved-changes-dialog/unsaved-changes-dialog';
import { ToastHost } from './shared/feedback/toast-host';

@Component({
  selector: 'app-root',
  imports: [
    UnsavedChangesDialog,
    ShellIcon,
    RouterOutlet,
    RouterLink,
    RouterLinkActive,
    MobileNavigation,
    CategoryMenu,
    SiteFooter,
    ToastHost,
  ],
  templateUrl: './app.html',
  styleUrls: ['./app.scss', './app-mobile.scss', './app-map.scss'],
})
export class App implements OnInit {
  readonly unsavedChanges = inject(UnsavedChangesService);
  readonly theme = inject(ThemeService);
  // Names what the button does to the theme on screen now.
  readonly themeLabel = computed(() =>
    this.theme.resolved() === 'dark' ? 'Ganti ke tema terang' : 'Ganti ke tema gelap',
  );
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
  // The header search shows the catalogue query it opened, so the active search stays visible.
  readonly headerQuery = computed(
    () => this.router.parseUrl(this.currentRoute()).queryParams['q'] ?? '',
  );
  readonly isChatRoute = computed(() => /^\/chat(?:[/?#]|$)/.test(this.currentRoute()));
  readonly isMapRoute = computed(() => this.currentRoute().split(/[?#]/)[0] === '/peta');
  readonly reverseAuctionRoute = computed(() => {
    if (this.session.isActiveSession() && this.session.hasRole('BUYER')) return '/buyer/requests';
    if (this.session.isActiveSession() && this.session.hasRole('VENDOR')) return '/seller/requests';
    return '/lelang-balik';
  });
  readonly isReverseAuctionRoute = computed(() =>
    /^\/(buyer\/requests|seller\/requests|lelang-balik|auctions)(\/|$)/.test(
      this.currentRoute().split(/[?#]/)[0],
    ),
  );
  readonly hasDiscoverySearch = computed(() =>
    ['/', '/peta', '/beranda', '/rentals'].includes(this.currentRoute().split(/[?#]/)[0]),
  );
  readonly hideMobileNavigation = computed(
    () =>
      (this.isBuyerMarketplace() && this.mobileBar() === 'detail') ||
      /^\/rentals\/[^/]+$/.test(this.currentRoute().split(/[?#]/)[0]),
  );
  // Phone header of the Buyer app: the home screen has location and search, top-level tabs a
  // compact bar, and every deeper screen a back button with its title.
  readonly mobileBar = computed<'home' | 'root' | 'detail'>(() => {
    const path = this.currentRoute().split(/[?#]/)[0];
    if (path === '/beranda' || path === '/') return 'home';
    const roots = [
      '/rentals',
      '/peta',
      '/lelang-balik',
      '/buyer/requests',
      '/orders',
      '/finance',
      '/chat',
      '/notifications',
    ];
    return roots.includes(path) ? 'root' : 'detail';
  });
  readonly mobileTitle = computed(() => {
    const path = this.currentRoute().split(/[?#]/)[0];
    const titles: [RegExp, string][] = [
      [/^\/rentals\//, 'Detail produk'],
      [/^\/lelang-balik\//, 'Detail kebutuhan'],
      [/^\/lelang-balik$/, 'Kebutuhan terbuka'],
      [/^\/checkout\//, 'Pembayaran'],
      [/^\/orders\/.+\/receipt/, 'Bukti transaksi'],
      [/^\/orders\//, 'Detail pesanan'],
      [/^\/buyer\/requests\/new/, 'Buat kebutuhan'],
      [/^\/buyer\/requests\//, 'Detail kebutuhan'],
      [/^\/auctions\//, 'Penawaran seller'],
      [/^\/members\//, 'Profil'],
      [/^\/account\//, 'Akun'],
      [/^\/verifications/, 'Verifikasi'],
    ];
    return titles.find(([pattern]) => pattern.test(path))?.[1] ?? '';
  });

  readonly isAccountAccessRoute = computed(() => {
    const segments = this.router.parseUrl(this.currentRoute()).root.children[PRIMARY_OUTLET]
      ?.segments;
    return (
      segments?.length === 2 &&
      segments[0].path === 'auth' &&
      ['reset-password', 'verify-email'].includes(segments[1].path)
    );
  });
  readonly isPublicMarketplaceRoute = computed(() =>
    /^(\/peta|\/beranda|\/rentals(?:\/[^/]+)?|\/lelang-balik(?:\/[^/]+)?)$/.test(
      this.currentRoute().split(/[?#]/)[0],
    ),
  );
  // The demo store only serves demo sessions, so it loads when one starts instead of joining the
  // initial bundle of every visitor.
  private readonly finance = inject(FinanceApiService);
  private readonly apiWallet = signal<Wallet | null>(null);
  private readonly apiWalletUnavailable = signal(false);
  readonly sessionError = signal<string | null>(null);

  readonly unreadNotifications = computed(() => this.notificationRealtime.unreadCount());
  // The badge number is part of the visible text, so it is part of the name too.
  readonly notificationLabel = computed(() =>
    this.unreadNotifications() > 0
      ? `Notifikasi, ${this.unreadNotifications()} belum dibaca`
      : 'Notifikasi',
  );
  readonly chatLabel = computed(() => {
    const unread = this.notificationRealtime.unreadChatCount();
    return unread > 0 ? `Chat, ${unread} belum dibaca` : 'Chat';
  });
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

    const shared = this.finance.currentWallet();
    return shared?.userId === this.session.user().id ? shared : this.apiWallet();
  });
  readonly buyerWalletLabel = computed(() => {
    const wallet = this.buyerWallet();
    if (!wallet) {
      if (this.session.mode() !== 'api') return formatMoney(0);
      // Empty while loading: the header draws a placeholder bar instead of the word "Memuat".
      return this.apiWalletUnavailable() ? 'Tidak tersedia' : '';
    }

    return formatMoney(wallet.balance, wallet.currency);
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
    const status = this.api.apiStatus();
    if (status === 'online') return 'API terhubung - lokal';
    if (status === 'offline') return 'Backend API tidak terhubung';
    return 'Memeriksa koneksi backend';
  });

  constructor() {
    effect(() => {
      if (this.api.authExpired()) this.navigateToAuth(true);
    });
    // A new screen opens at its top. Query-only changes such as tabs keep the reading position,
    // and Back/Forward leave restoration to the browser.
    const scroller = inject(ViewportScroller);
    let lastPath = this.router.url.split(/[?#]/)[0];
    let fromHistory = false;
    this.router.events.subscribe((event) => {
      this.revealActiveNav();
      if (event instanceof NavigationStart) fromHistory = event.navigationTrigger === 'popstate';
      if (!(event instanceof NavigationEnd)) return;
      const path = event.urlAfterRedirects.split(/[?#]/)[0];
      if (path !== lastPath && !fromHistory) scroller.scrollToPosition([0, 0]);
      lastPath = path;
    });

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

  goBack(): void {
    if (window.history.length > 1) window.history.back();
    else void this.router.navigateByUrl('/peta');
  }

  // Header search opens the catalogue with the words as its query.
  searchCatalog(event: Event): void {
    event.preventDefault();
    const form = event.target as HTMLFormElement;
    const query = String(new FormData(form).get('q') || '').trim();
    const destination =
      !this.session.isActiveSession() || this.isPublicMarketplaceRoute() ? '/peta' : '/rentals';
    const path = this.currentRoute().split(/[?#]/)[0];
    const discovery = path === '/peta' || path === '/rentals';
    void this.router.navigate([discovery ? path : destination], {
      queryParams: {
        ...(discovery ? this.router.parseUrl(this.currentRoute()).queryParams : {}),
        q: query || null,
        page: null,
      },
    });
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
