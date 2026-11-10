import { describe, expect, it } from '@jest/globals';
import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';

import { AppIcon } from './icon';
import { ICONS } from './icon-data';

@Component({
  imports: [AppIcon],
  template: `
    <svg iconArrowRightS size="16" class="next"></svg>
    <svg iconVerifiedBadge size="14" aria-label="Terverifikasi"></svg>
  `,
})
class Host {}

describe('AppIcon', () => {
  it('draws the Remix paths, keeps the template class and hides decorative icons', () => {
    const fixture = TestBed.createComponent(Host);
    fixture.detectChanges();
    const [decorative, labelled] = Array.from(
      fixture.nativeElement.querySelectorAll('svg'),
    ) as SVGElement[];

    expect(decorative.getAttribute('width')).toBe('16');
    expect(decorative.getAttribute('height')).toBe('16');
    expect(decorative.getAttribute('viewBox')).toBe('0 0 24 24');
    expect(decorative.classList).toContain('next');
    expect(decorative.classList).toContain('icon-arrow-right-s-line');
    expect(decorative.getAttribute('aria-hidden')).toBe('true');
    expect(decorative.querySelector('path')?.getAttribute('d')).toBe(ICONS['arrowrights'].paths[0]);

    expect(labelled.getAttribute('role')).toBe('img');
    expect(labelled.hasAttribute('aria-hidden')).toBe(false);
  });
});
