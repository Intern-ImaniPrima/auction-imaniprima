import { afterEach, describe, expect, it } from '@jest/globals';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { of } from 'rxjs';

import { CatalogCategoriesService } from '../../core/catalog-categories.service';
import { Category } from '../../core/models';
import { SiteFooter } from './site-footer';

describe('SiteFooter', () => {
  afterEach(() => {
    TestBed.resetTestingModule();
  });

  function render(role: 'BUYER' | 'VENDOR' | 'ADMIN', userId = 'user-1') {
    TestBed.configureTestingModule({
      imports: [SiteFooter],
      providers: [
        provideRouter([]),
        {
          provide: CatalogCategoriesService,
          useValue: {
            list: () => of([{ category: { id: 'trucks', name: 'Truk' } as Category, count: 12 }]),
          },
        },
      ],
    });
    const fixture = TestBed.createComponent(SiteFooter);
    fixture.componentRef.setInput('audience', role);
    fixture.componentRef.setInput('userId', userId);
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }

  it('gives buyers the categories with listings and their marketplace links', () => {
    const footer = render('BUYER');
    const headings = Array.from(footer.querySelectorAll('h3')).map((item) => item.textContent);

    expect(headings).toEqual(['Kategori', 'Sewa', 'Transaksi', 'Akun']);
    expect(footer.querySelector('a[href="/rentals?category=trucks"]')?.textContent).toContain(
      'Truk',
    );
    expect(footer.querySelector('a[href="/members/user-1"]')).not.toBeNull();
    expect(footer.querySelector('a[href="/buyer/requests"]')?.textContent).toContain(
      'Lelang balik',
    );
    expect(footer.querySelector('a[href="/lelang-balik"]')?.textContent).toContain(
      'Kebutuhan terbuka',
    );
    expect(footer.textContent).toContain('disimulasikan');
  });

  it('keeps guest reverse discovery public without linking to a private member profile', () => {
    const footer = render('BUYER', '');
    expect(footer.querySelector('a[href="/lelang-balik"]')?.textContent).toContain('Lelang balik');
    expect(footer.querySelector('a[href="/buyer/requests"]')).toBeNull();
    expect(footer.querySelector('a[href^="/members/"]')).toBeNull();
  });

  it('gives sellers a compact footer without duplicating the sidebar or marketing copy', () => {
    const seller = render('VENDOR');
    expect(seller.querySelector('.workspace-footer')).not.toBeNull();
    expect(seller.querySelector('.footer-story, .footer-brand, .footer-column')).toBeNull();
    expect(seller.querySelector('a[href="/account/security"]')).not.toBeNull();
    expect(seller.querySelector('a[href="/notifications"]')).not.toBeNull();
    expect(seller.querySelector('a[href^="/rentals"]')).toBeNull();
    expect(seller.textContent).toContain('disimulasikan');
  });

  it('gives admins the same compact workspace footer and no seller links', () => {
    const admin = render('ADMIN');
    expect(admin.querySelector('.workspace-footer')).not.toBeNull();
    expect(admin.querySelector('.footer-story, .footer-column')).toBeNull();
    expect(admin.querySelector('a[href="/account/security"]')).not.toBeNull();
    expect(admin.querySelector('a[href="/assets"]')).toBeNull();
  });
});
