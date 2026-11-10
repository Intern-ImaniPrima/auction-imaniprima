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

  it('cycles system, light and dark and remembers explicit choices', () => {
    systemDark = false;
    const theme = TestBed.inject(ThemeService);
    theme.cycle();
    TestBed.tick();
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
    expect(localStorage.getItem('imani-theme')).toBe('light');
    theme.cycle();
    TestBed.tick();
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    expect(localStorage.getItem('imani-theme')).toBe('dark');
    theme.cycle();
    TestBed.tick();
    expect(theme.preference()).toBe('system');
    expect(localStorage.getItem('imani-theme')).toBeNull();
  });

  it('restores a saved choice', () => {
    localStorage.setItem('imani-theme', 'dark');
    const theme = TestBed.inject(ThemeService);
    TestBed.tick();
    expect(theme.preference()).toBe('dark');
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
  });
});
