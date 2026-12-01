import { DestroyRef, Injectable, computed, effect, inject, signal } from '@angular/core';

export type ThemePreference = 'system' | 'light' | 'dark';

const STORAGE_KEY = 'imani-theme';

/**
 * Viewer's colour theme. The resolved theme is written to <html data-theme>, which is the
 * only switch the stylesheet reads; "system" follows the operating system and its changes.
 */
@Injectable({ providedIn: 'root' })
export class ThemeService {
  readonly preference = signal<ThemePreference>(this.readSaved());
  private readonly systemDark = signal(this.mediaQuery()?.matches ?? false);
  readonly resolved = computed(() =>
    this.preference() === 'system' ? (this.systemDark() ? 'dark' : 'light') : this.preference(),
  );

  constructor() {
    const query = this.mediaQuery();
    const listener = (event: MediaQueryListEvent) => this.systemDark.set(event.matches);
    query?.addEventListener?.('change', listener);
    inject(DestroyRef).onDestroy(() => query?.removeEventListener?.('change', listener));

    effect(() => {
      document.documentElement.setAttribute('data-theme', this.resolved());
      const preference = this.preference();
      try {
        if (preference === 'system') localStorage.removeItem(STORAGE_KEY);
        else localStorage.setItem(STORAGE_KEY, preference);
      } catch {
        // Storage may be unavailable (private mode); the choice lasts for this page only.
      }
    });
  }

  /**
   * Flips what the viewer sees, light <-> dark, on every press. A choice that matches the
   * operating system is stored as "system" so it keeps following later OS changes.
   */
  cycle(): void {
    const next = this.resolved() === 'dark' ? 'light' : 'dark';
    const system = this.systemDark() ? 'dark' : 'light';
    this.preference.set(next === system ? 'system' : next);
  }

  private mediaQuery(): MediaQueryList | null {
    return typeof window !== 'undefined' && window.matchMedia
      ? window.matchMedia('(prefers-color-scheme: dark)')
      : null;
  }

  private readSaved(): ThemePreference {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      return saved === 'light' || saved === 'dark' ? saved : 'system';
    } catch {
      return 'system';
    }
  }
}
