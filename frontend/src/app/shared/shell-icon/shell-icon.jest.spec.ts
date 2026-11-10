import { describe, expect, it } from '@jest/globals';
import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';

import { ShellIcon } from './shell-icon';
import { SHELL_ICONS } from './shell-icon-data';

@Component({
  imports: [ShellIcon],
  template: `<svg iconNotification3 size="18"></svg>`,
})
class Host {}

describe('ShellIcon', () => {
  it('draws the Remix paths of the shell icon', () => {
    const fixture = TestBed.createComponent(Host);
    fixture.detectChanges();
    const svg = fixture.nativeElement.querySelector('svg') as SVGElement;

    expect(svg.getAttribute('width')).toBe('18');
    expect(svg.getAttribute('viewBox')).toBe('0 0 24 24');
    expect(svg.getAttribute('fill')).toBe('currentColor');
    expect(svg.getAttribute('aria-hidden')).toBe('true');
    expect(svg.classList).toContain('icon-notification-3-line');
    expect(svg.querySelectorAll('path')).toHaveLength(SHELL_ICONS['notification3'].paths.length);
  });
});
