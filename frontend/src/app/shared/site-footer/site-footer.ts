import { Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router, RouterLink } from '@angular/router';
import { filter, map } from 'rxjs';

import { CatalogCategoriesService, CatalogCategory } from '../../core/catalog-categories.service';

export type FooterRole = 'BUYER' | 'VENDOR' | 'ADMIN';

interface FooterLink {
  label: string;
  path: string;
  queryParams?: Record<string, string>;
}

interface FooterColumn {
  title: string;
  links: FooterLink[];
}

// Catalogue links belong to the Buyer footer. Seller/Admin keep a compact workspace footer.
@Component({
  selector: 'app-site-footer',
  imports: [RouterLink],
  templateUrl: './site-footer.html',
  styleUrl: './site-footer.scss',
  // The map is a full-screen app surface; a page footer under it read as a website.
  host: { '[class.hidden-on-map]': 'onMap()' },
})
export class SiteFooter {
  readonly audience = input.required<FooterRole>();
  readonly userId = input('');

  private readonly catalogCategories = inject(CatalogCategoriesService);
  private readonly router = inject(Router);
  private readonly url = toSignal(
    this.router.events.pipe(
      filter((event) => event instanceof NavigationEnd),
      map(() => this.router.url),
    ),
    { initialValue: this.router.url },
  );
  readonly onMap = computed(() => this.url().split(/[?#]/)[0] === '/peta');
  readonly categories = signal<CatalogCategory[]>([]);
  readonly year = new Date().getFullYear();

  readonly columns = computed<FooterColumn[]>(() => {
    if (this.audience() !== 'BUYER') return [];
    const profile = this.userId()
      ? [{ label: 'Profil saya', path: `/members/${this.userId()}` }]
      : [];
    return [
      {
        title: 'Kategori',
        // The largest categories plus a link to all, so this column is as long as the others.
        links: [
          ...this.categories()
            .slice(0, 5)
            .map(({ category }) => ({
              label: category.name,
              path: '/rentals',
              queryParams: { category: category.id },
            })),
          { label: 'Semua kategori', path: '/rentals' },
        ],
      },
      {
        title: 'Sewa',
        links: [
          { label: 'Peta produk', path: '/peta' },
          { label: 'Beranda', path: '/beranda' },
          { label: 'Sewa langsung', path: '/rentals' },
          { label: 'Lelang balik', path: this.userId() ? '/buyer/requests' : '/lelang-balik' },
          ...(this.userId() ? [{ label: 'Kebutuhan terbuka', path: '/lelang-balik' }] : []),
          { label: 'Buat kebutuhan', path: '/buyer/requests/new' },
        ],
      },
      {
        title: 'Transaksi',
        links: [
          { label: 'Pesanan saya', path: '/orders' },
          { label: 'Wallet dan pembayaran', path: '/finance' },
          { label: 'Chat', path: '/chat' },
          { label: 'Notifikasi', path: '/notifications' },
        ],
      },
      {
        title: 'Akun',
        links: [
          ...profile,
          { label: 'Keamanan akun', path: '/account/security' },
          { label: 'Verifikasi KYC', path: '/verifications' },
        ],
      },
    ];
  });

  constructor() {
    effect(() => {
      if (this.audience() !== 'BUYER') return;
      untracked(() =>
        this.catalogCategories.list().subscribe((items) => this.categories.set(items)),
      );
    });
  }
}
