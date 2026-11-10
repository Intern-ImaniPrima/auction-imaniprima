import { afterEach, describe, expect, it } from '@jest/globals';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';

import { Showcase, ShowcaseSlide } from './showcase';

function slide(id: string): ShowcaseSlide {
  return {
    image: `https://images.test/${id}.jpg`,
    chip: 'Heavy Equipment Rental · Kota Samarinda',
    title: `Excavator ${id}`,
    subtitle: 'Borneo Alat Berat Mandiri (Demo)',
    link: ['/rentals', id],
  };
}

describe('Showcase', () => {
  afterEach(() => {
    TestBed.resetTestingModule();
  });

  function render(slides: ShowcaseSlide[], withSide: boolean) {
    TestBed.configureTestingModule({ imports: [Showcase], providers: [provideRouter([])] });
    const fixture = TestBed.createComponent(Showcase);
    fixture.componentRef.setInput('slides', slides);
    fixture.componentRef.setInput(
      'side',
      withSide
        ? {
            image: null,
            title: 'Crane 50 Ton',
            subtitle: 'Seller',
            action: 'Lihat jadwal',
            actionDetail: 'Rp9.500.000/hari',
            link: ['/rentals', 'side'],
          }
        : null,
    );
    fixture.detectChanges();
    return fixture;
  }

  it('shows the current slide with its link and wraps around with the arrows', () => {
    const fixture = render([slide('a'), slide('b'), slide('c')], true);
    const element: HTMLElement = fixture.nativeElement;

    expect(element.querySelector('.featured-item strong')?.textContent).toContain('Excavator a');
    expect(element.querySelector('.featured-item')?.getAttribute('href')).toBe('/rentals/a');
    expect(element.querySelector('.featured-steps span')?.textContent).toBe('1/3');

    (element.querySelector('[aria-label="Sebelumnya"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(element.querySelector('.featured-item strong')?.textContent).toContain('Excavator c');

    expect(element.querySelector('.side-action')?.textContent).toContain('Rp9.500.000/hari');
  });

  it('spans the full width without a side item and hides arrows for one slide', () => {
    const element: HTMLElement = render([slide('only')], false).nativeElement;

    expect(element.querySelector('.featured')?.classList).toContain('single');
    expect(element.querySelector('.featured-side')).toBeNull();
    expect(element.querySelector('.featured-steps')).toBeNull();
  });
});
