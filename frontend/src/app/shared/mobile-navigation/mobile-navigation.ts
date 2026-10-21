import {
  Component,
  DestroyRef,
  ElementRef,
  computed,
  inject,
  output,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router, RouterLink } from '@angular/router';
import {
  LucideBell,
  LucideBoxes,
  LucideChevronRight,
  LucideClipboardList,
  LucideGavel,
  LucideLayoutDashboard,
  LucideLogOut,
  LucideMessageCircle,
  LucideSettings2,
  LucideShieldCheck,
  LucideUserRound,
  LucideWalletCards,
  LucideX,
} from '@lucide/angular';
import { SessionService } from '../../core/session.service';

interface MobileDestination {
  label: string;
  path: string;
  icon: 'catalog' | 'requests' | 'orders' | 'wallet' | 'home' | 'review' | 'verification';
}

@Component({
  selector: 'app-mobile-navigation',
  imports: [
    RouterLink,
    LucideBell,
    LucideBoxes,
    LucideChevronRight,
    LucideClipboardList,
    LucideGavel,
    LucideLayoutDashboard,
    LucideLogOut,
    LucideMessageCircle,
    LucideSettings2,
    LucideShieldCheck,
    LucideUserRound,
    LucideWalletCards,
    LucideX,
  ],
  templateUrl: './mobile-navigation.html',
  styleUrl: './mobile-navigation.scss',
})
export class MobileNavigation {
  readonly session = inject(SessionService);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);
  private readonly accountDialog = viewChild<ElementRef<HTMLDialogElement>>('accountDialog');
  readonly logout = output<void>();
  readonly destinations = computed<MobileDestination[]>(() => {
    if (this.session.hasRole('ADMIN')) {
      return [
        { label: 'Operasional', path: '/admin', icon: 'home' },
        { label: 'Listing', path: '/admin/listings', icon: 'review' },
        { label: 'Verifikasi', path: '/admin/verifications', icon: 'verification' },
      ];
    }
    if (this.session.hasRole('VENDOR')) {
      return [
        { label: 'Beranda', path: '/dashboard', icon: 'home' },
        { label: 'Listing', path: '/assets', icon: 'catalog' },
        { label: 'Permintaan', path: '/seller/requests', icon: 'requests' },
        { label: 'Pesanan', path: '/orders', icon: 'orders' },
      ];
    }
    return [
      { label: 'Sewa', path: '/rentals', icon: 'catalog' },
      { label: 'Kebutuhan', path: '/buyer/requests', icon: 'requests' },
      { label: 'Pesanan', path: '/orders', icon: 'orders' },
      { label: 'Wallet', path: '/finance', icon: 'wallet' },
    ];
  });

  constructor() {
    this.router.events.pipe(takeUntilDestroyed(this.destroyRef)).subscribe((event) => {
      if (event instanceof NavigationEnd) this.closeAccount();
    });
  }

  isActive(destination: MobileDestination): boolean {
    const path = this.router.url.split('?')[0];
    if (destination.path === '/admin') return path === '/admin' || path.startsWith('/orders/');
    if (destination.path === '/rentals' && path.startsWith('/checkout/rentals/')) return true;
    if (destination.icon === 'requests' && path.startsWith('/auctions')) return true;
    return path === destination.path || path.startsWith(`${destination.path}/`);
  }

  openAccount(): void {
    this.accountDialog()?.nativeElement.showModal();
  }
  isAccountActive(): boolean {
    return ['/verifications', '/notifications', '/account/', '/admin/configuration'].some((path) =>
      this.router.url.startsWith(path),
    );
  }
  closeAccount(): void {
    this.accountDialog()?.nativeElement.close();
  }
  onBackdropClick(event: MouseEvent): void {
    if (event.target === event.currentTarget) this.closeAccount();
  }
  endSession(): void {
    this.closeAccount();
    this.logout.emit();
  }
}
