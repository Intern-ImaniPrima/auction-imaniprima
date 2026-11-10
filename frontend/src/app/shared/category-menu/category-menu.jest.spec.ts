import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { of } from 'rxjs';

import { CatalogCategoriesService } from '../../core/catalog-categories.service';
import { Category } from '../../core/models';
import { CategoryMenu } from './category-menu';

describe('CategoryMenu', () => {
  afterEach(() => {
    TestBed.resetTestingModule();
  });

  function setup() {
    const list = jest.fn(() =>
      of([
        { category: { id: 'trucks', name: 'Truk' } as Category, count: 12 },
        { category: { id: 'cranes', name: 'Crane' } as Category, count: 4 },
      ]),
    );
    TestBed.configureTestingModule({
      imports: [CategoryMenu],
      providers: [provideRouter([]), { provide: CatalogCategoriesService, useValue: { list } }],
    });
    const fixture = TestBed.createComponent(CategoryMenu);
    fixture.detectChanges();
    return { fixture, list, element: fixture.nativeElement as HTMLElement };
  }

  it('loads the categories on first open and links each one to the filtered catalogue', () => {
    const { fixture, list, element } = setup();
    const trigger = element.querySelector('.category-trigger') as HTMLButtonElement;

    expect(element.querySelector('.category-panel')).toBeNull();
    trigger.click();
    fixture.detectChanges();

    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    const links = Array.from(element.querySelectorAll('.category-panel a'));
    expect(links.map((link) => link.getAttribute('href'))).toEqual([
      '/rentals',
      '/rentals?category=trucks',
      '/rentals?category=cranes',
    ]);
    expect(links[1].textContent).toContain('12');

    trigger.click();
    trigger.click();
    expect(list).toHaveBeenCalledTimes(1);
  });

  it('closes on a click elsewhere and on Escape', () => {
    const { fixture, element } = setup();
    (element.querySelector('.category-trigger') as HTMLButtonElement).click();
    fixture.detectChanges();

    document.body.click();
    fixture.detectChanges();
    expect(element.querySelector('.category-panel')).toBeNull();

    fixture.componentInstance.toggle();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    fixture.detectChanges();
    expect(fixture.componentInstance.open()).toBe(false);
  });
});
