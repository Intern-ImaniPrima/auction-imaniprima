import { afterEach, beforeEach, describe, expect, it } from '@jest/globals';
import { TestBed } from '@angular/core/testing';
import { ThemeService } from './theme.service';

describe('ThemeService', () => {
  let systemDark = false;
  beforeEach(() => {
    localStorage.clear();
    document.documentElement.removeAttribute('data-theme');
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      value: () => ({
        matches: systemDark,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
      }),
    });
  });
  afterEach(() => {
    TestBed.resetTestingModule();
  });

  it('follows the system preference by default without saving a choice', () => {
    systemDark = true;
    const theme = TestBed.inject(ThemeService);
    TestBed.tick();
    expect(theme.preference()).toBe('system');
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    expect(localStorage.getItem('imani-theme')).toBeNull();
  });

  it('flips the visible theme on every press and stores a choice matching the OS as system', () => {
    systemDark = false;
    const theme = TestBed.inject(ThemeService);
    theme.cycle();
    TestBed.tick();
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    expect(localStorage.getItem('imani-theme')).toBe('dark');
    theme.cycle();
    TestBed.tick();
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
    expect(theme.preference()).toBe('system');
    expect(localStorage.getItem('imani-theme')).toBeNull();
  });

  it('flips a stale explicit choice that already matches the OS instead of doing nothing', () => {
    localStorage.setItem('imani-theme', 'light');
    systemDark = false;
    const theme = TestBed.inject(ThemeService);
    theme.cycle();
    TestBed.tick();
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
  });

  it('restores a saved choice', () => {
    localStorage.setItem('imani-theme', 'dark');
    const theme = TestBed.inject(ThemeService);
    TestBed.tick();
    expect(theme.preference()).toBe('dark');
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
  });
});
