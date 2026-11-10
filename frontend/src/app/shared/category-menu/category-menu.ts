import { Component, ElementRef, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ShellIcon } from '../shell-icon/shell-icon';

import { CatalogCategoriesService, CatalogCategory } from '../../core/catalog-categories.service';
import { Spinner } from '../spinner/spinner';

// "Semua kategori" button of the Buyer header: a menu of the categories that have listings, each
// opening the catalogue filtered to it. They load on first open.
@Component({
  selector: 'app-category-menu',
  imports: [ShellIcon, RouterLink, Spinner],
  templateUrl: './category-menu.html',
  styleUrl: './category-menu.scss',
  host: {
    '(document:click)': 'closeOnOutsideClick($event)',
    '(document:keydown.escape)': 'open.set(false)',
  },
})
export class CategoryMenu {
  private readonly catalogCategories = inject(CatalogCategoriesService);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  readonly open = signal(false);
  readonly loading = signal(false);
  readonly categories = signal<CatalogCategory[] | null>(null);

  toggle(): void {
    this.open.update((value) => !value);
    if (this.open() && this.categories() === null && !this.loading()) this.load();
  }

  closeOnOutsideClick(event: Event): void {
    if (this.open() && !this.host.nativeElement.contains(event.target as Node)) {
      this.open.set(false);
    }
  }

  private load(): void {
    this.loading.set(true);
    this.catalogCategories.list().subscribe((items) => {
      this.categories.set(items);
      this.loading.set(false);
    });
  }
}
