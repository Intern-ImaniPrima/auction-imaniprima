import { Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';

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
})
export class SiteFooter {
  readonly audience = input.required<FooterRole>();
  readonly userId = input('');

  private readonly catalogCategories = inject(CatalogCategoriesService);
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
        links: this.categories().map(({ category }) => ({
          label: category.name,
          path: '/rentals',
          queryParams: { category: category.id },
        })),
      },
      {
        title: 'Sewa',
        links: [
          { label: 'Beranda', path: '/beranda' },
          { label: 'Sewa langsung', path: '/rentals' },
          { label: 'Peta listing', path: '/peta' },
          { label: 'Lelang balik', path: '/buyer/requests' },
          { label: 'Buat permintaan', path: '/buyer/requests/new' },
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
