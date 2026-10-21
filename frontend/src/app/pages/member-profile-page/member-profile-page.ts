import { DatePipe } from '@angular/common';
import { Component, DestroyRef, OnInit, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import {
  LucideBadgeCheck,
  LucideBell,
  LucideBoxes,
  LucideCalendarDays,
  LucideChevronLeft,
  LucideChevronRight,
  LucideClipboardList,
  LucideGavel,
  LucideLayoutGrid,
  LucideLock,
  LucideMailCheck,
  LucideMessageCircle,
  LucideSearch,
  LucideShieldCheck,
  LucideStore,
  LucideWalletCards,
} from '@lucide/angular';
import { Subject, catchError, map, of, switchMap } from 'rxjs';
import { MemberApiService, MemberProfile } from '../../core/member-api.service';
import { SessionService } from '../../core/session.service';
import { MemberActions } from '../../shared/member-actions/member-actions';
import { MoneyPipe } from '../../shared/money.pipe';

interface AccountMenuItem {
  route: string;
  label: string;
  hint: string;
  icon: string;
}

const BUYER_MENU: AccountMenuItem[] = [
  {
    route: '/orders',
    label: 'Pesanan saya',
    hint: 'Pembayaran, jadwal dan bukti transaksi',
    icon: 'orders',
  },
  {
    route: '/buyer/requests',
    label: 'Kebutuhan saya',
    hint: 'Lelang balik dan penawaran seller',
    icon: 'requests',
  },
  { route: '/finance', label: 'Wallet', hint: 'Saldo, top up dan riwayat', icon: 'wallet' },
];

const SELLER_MENU: AccountMenuItem[] = [
  {
    route: '/dashboard',
    label: 'Ringkasan',
    hint: 'Yang perlu ditindaklanjuti hari ini',
    icon: 'dashboard',
  },
  {
    route: '/assets',
    label: 'Listing & jadwal',
    hint: 'Layanan, harga dan ketersediaan',
    icon: 'listings',
  },
  {
    route: '/orders',
    label: 'Pesanan masuk',
    hint: 'Pembayaran buyer dan pemenuhan',
    icon: 'orders',
  },
];

const SHARED_MENU: AccountMenuItem[] = [
  { route: '/chat', label: 'Chat', hint: 'Percakapan dengan buyer atau seller', icon: 'chat' },
  {
    route: '/notifications',
    label: 'Notifikasi',
    hint: 'Pembaruan pesanan dan pembayaran',
    icon: 'notifications',
  },
  {
    route: '/verifications',
    label: 'Status verifikasi',
    hint: 'KYC atau KYB akun Anda',
    icon: 'verification',
  },
  {
    route: '/account/email-verification',
    label: 'Verifikasi email',
    hint: 'Konfirmasi alamat email',
    icon: 'email',
  },
  {
    route: '/account/security',
    label: 'Keamanan akun',
    hint: 'Kata sandi dan autentikasi dua langkah',
    icon: 'security',
  },
];

@Component({
  selector: 'app-member-profile-page',
  imports: [
    MoneyPipe,
    DatePipe,
    RouterLink,
    MemberActions,
    LucideBadgeCheck,
    LucideBell,
    LucideBoxes,
    LucideCalendarDays,
    LucideChevronLeft,
    LucideChevronRight,
    LucideClipboardList,
    LucideGavel,
    LucideLayoutGrid,
    LucideLock,
    LucideMailCheck,
    LucideMessageCircle,
    LucideSearch,
    LucideShieldCheck,
    LucideStore,
    LucideWalletCards,
  ],
  templateUrl: './member-profile-page.html',
  styleUrl: './member-profile-page.scss',
})
export class MemberProfilePage implements OnInit {
  readonly session = inject(SessionService);
  private readonly api = inject(MemberApiService);
  private readonly route = inject(ActivatedRoute);
  private readonly destroyRef = inject(DestroyRef);
  private readonly changes = new Subject<void>();
  readonly profile = signal<MemberProfile | null>(null);
  readonly loading = signal(true);
  readonly error = signal('');
  readonly page = signal(1);
  readonly query = signal('');
  private memberId = '';

  ngOnInit(): void {
    this.changes
      .pipe(
        switchMap(() => {
          this.loading.set(true);
          this.error.set('');
          return this.api.get(this.memberId, this.page(), this.query()).pipe(
            map((profile) => ({ profile, error: '' })),
            catchError(() =>
              of({ profile: null, error: 'Profil belum dapat dibuka atau akun tidak tersedia.' }),
            ),
          );
        }),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe((result) => {
        this.profile.set(result.profile);
        this.error.set(result.error);
        this.loading.set(false);
      });
    this.route.paramMap.pipe(takeUntilDestroyed(this.destroyRef)).subscribe((params) => {
      this.memberId = params.get('id') || '';
      this.page.set(1);
      this.query.set('');
      this.profile.set(null);
      this.reload();
    });
  }
  reload(): void {
    this.changes.next();
  }
  search(event: Event): void {
    event.preventDefault();
    this.page.set(1);
    this.reload();
  }
  setQuery(event: Event): void {
    this.query.set((event.target as HTMLInputElement).value);
  }
  turnPage(page: number): void {
    this.page.set(page);
    this.reload();
  }
  isOwnProfile(memberId: string): boolean {
    return memberId === this.session.user().id;
  }

  accountMenu(role: 'BUYER' | 'VENDOR'): AccountMenuItem[] {
    return [...(role === 'VENDOR' ? SELLER_MENU : BUYER_MENU), ...SHARED_MENU];
  }

  initials(name: string): string {
    const words = name.trim().split(/\s+/).filter(Boolean);
    if (!words.length) return '?';
    return (words.length > 1 ? words[0][0] + words[1][0] : words[0].slice(0, 2)).toUpperCase();
  }

  memberSince(joinedAt: string, now = new Date()): string {
    const joined = new Date(joinedAt);
    const months =
      (now.getFullYear() - joined.getFullYear()) * 12 + (now.getMonth() - joined.getMonth());
    if (months < 1) return 'Kurang dari sebulan';
    if (months < 12) return `${months} bulan`;
    const years = Math.floor(months / 12);
    const rest = months % 12;
    return rest ? `${years} tahun ${rest} bulan` : `${years} tahun`;
  }

  unit(value: string): string {
    return (
      (
        {
          HOUR: 'jam',
          DAY: 'hari',
          NIGHT: 'malam',
          SERVICE: 'layanan',
          WEEK: 'minggu',
          MONTH: 'bulan',
        } as Record<string, string>
      )[value.toUpperCase()] || value.toLowerCase()
    );
  }
}
