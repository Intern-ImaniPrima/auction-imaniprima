import {
  Component,
  DestroyRef,
  afterNextRender,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import { MapServices, PlaceResult } from '../../core/map-services';
import { AppIcon } from '../icon/icon';
import { extractMapUrl, isOsmShortLink, osmSearchQuery, parseMapInput } from '../../core/map-input';

@Component({
  selector: 'app-place-search',
  imports: [AppIcon],
  template: `
    <label class="search-label"
      >{{ label() }}
      <span class="search-row">
        <input
          type="search"
          [value]="query()"
          [disabled]="disabled()"
          maxlength="2000"
          placeholder="Nama tempat, jalan, koordinat, atau tempel tautan peta"
          (input)="update($any($event.target).value)"
          (keydown.enter)="$event.preventDefault(); search('search')"
        />
        <button
          type="button"
          [disabled]="disabled() || busy() || query().trim().length < 3"
          (click)="search('search')"
        >
          <svg iconSearch size="18"></svg><span>{{ busy() ? 'Mencari…' : 'Cari' }}</span>
        </button>
      </span>
    </label>
    @if (error()) {
      <p role="alert">{{ error() }}</p>
    }
    @if (hint()) {
      <p class="search-hint" role="status">{{ hint() }}</p>
    }
    @if (results().length) {
      <ul aria-label="Hasil pencarian lokasi">
        @for (place of results(); track place.id) {
          <li>
            <button type="button" (click)="choose(place)">
              <strong>{{ place.label }}</strong
              ><span>{{ place.address }}</span>
            </button>
          </li>
        }
      </ul>
    }
    @if (maps.configuration().searchEnabled) {
      @if (maps.configuration().provider === 'google') {
        <small>Google Maps · Saran muncul otomatis saat mengetik atau tempel tautan peta.</small>
      } @else {
        <small
          ><a
            href="https://www.openstreetmap.org/copyright"
            target="_blank"
            rel="noopener noreferrer"
            >OpenStreetMap</a
          >
          · Ketik min. 3 huruf untuk saran otomatis, atau tempel tautan Google Maps / OSM.</small
        >
      }
    }
  `,
  styles: `
    :host {
      display: block;
      min-width: 0;
    }
    .search-label {
      display: grid;
      gap: 8px;
      font-weight: 600;
    }
    .search-row {
      display: flex;
      gap: 8px;
      min-width: 0;
    }
    .search-row > button {
      min-width: 84px;
      justify-content: center;
      white-space: nowrap;
    }
    input {
      min-width: 0;
      width: 100%;
      min-height: 44px;
      padding: 10px 12px;
      border: 1px solid var(--color-border);
      border-radius: var(--radius-sm);
      background: var(--color-surface);
      color: var(--color-text);
      font: inherit;
    }
    button {
      display: flex;
      align-items: center;
      gap: 6px;
      min-height: 44px;
      border: 1px solid var(--color-border);
      border-radius: var(--radius-sm);
      padding: 8px 12px;
      background: var(--color-surface);
      color: var(--color-text);
      font: inherit;
      cursor: pointer;
    }
    button:disabled {
      opacity: var(--opacity-disabled);
      cursor: not-allowed;
    }
    p {
      color: var(--color-danger-text);
      font-size: var(--text-sm);
    }
    p.search-hint {
      color: var(--color-text-secondary);
    }
    ul {
      list-style: none;
      max-height: 240px;
      overflow: auto;
      padding: 0;
      margin: 8px 0;
      border: 1px solid var(--color-border);
      border-radius: var(--radius-sm);
    }
    li + li {
      border-top: 1px solid var(--color-border);
    }
    li button {
      width: 100%;
      border: 0;
      border-radius: 0;
      display: grid;
      text-align: left;
      gap: 4px;
      min-width: 0;
      overflow-wrap: anywhere;
    }
    li span,
    small {
      font-size: var(--text-sm);
      color: var(--color-text-secondary);
    }
  `,
})
export class PlaceSearch {
  readonly maps = inject(MapServices);
  readonly label = input('Cari lokasi');
  readonly fallbackHint = input('Coba lagi atau pilih titik di peta.');
  readonly disabled = input(false);
  readonly regionHint = input<string | null>(null);
  readonly selected = output<PlaceResult>();
  readonly query = signal('');
  readonly results = signal<PlaceResult[]>([]);
  readonly busy = signal(false);
  readonly error = signal<string | null>(null);
  readonly hint = signal<string | null>(null);
  private sequence = 0;
  private debounceTimer: ReturnType<typeof setTimeout> | null = null;

  constructor() {
    afterNextRender(() => {
      void this.maps.load();
    });
    inject(DestroyRef).onDestroy(() => {
      this.sequence++;
      this.clearTimer();
    });
  }

  private clearTimer(): void {
    if (this.debounceTimer !== null) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
  }

  update(value: string): void {
    this.clearTimer();
    this.query.set(value);
    this.sequence++;
    this.results.set([]);
    this.busy.set(false);
    this.error.set(null);
    this.hint.set(null);

    if (this.disabled()) return;
    const trimmed = value.trim();
    if (!trimmed) return;

    if (parseMapInput(trimmed) || extractMapUrl(trimmed)) {
      this.debounceTimer = setTimeout(() => {
        this.debounceTimer = null;
        void this.search('search');
      }, 300);
      return;
    }

    if (
      trimmed.length >= 3 &&
      !/^https?:\/\//i.test(trimmed) &&
      this.maps.configuration().searchEnabled
    ) {
      this.debounceTimer = setTimeout(() => {
        this.debounceTimer = null;
        void this.search('autocomplete');
      }, 400);
    }
  }

  async search(mode: 'autocomplete' | 'search' = 'search'): Promise<void> {
    this.clearTimer();
    if (this.disabled() || this.busy()) return;
    let query = this.query().trim();
    const point = parseMapInput(query);
    if (point) {
      this.choose({ id: 'coordinates', label: query, address: query, point });
      return;
    }
    if (query.length < 3) return;
    const embeddedUrl = extractMapUrl(query);
    const linkCandidate = embeddedUrl || (/^https?:\/\//i.test(query) ? query : null);
    if (!linkCandidate && query.length > 200) {
      this.error.set('Pencarian alamat maksimal 200 karakter.');
      return;
    }
    const sequence = ++this.sequence;
    this.busy.set(true);
    this.error.set(null);
    this.hint.set(null);
    this.results.set([]);
    try {
      if (linkCandidate) {
        let result: { point: { latitude: number; longitude: number } | null; query: string | null };
        if (isOsmShortLink(linkCandidate)) {
          result = await this.maps.resolveLink(linkCandidate);
        } else {
          const osmQuery = osmSearchQuery(linkCandidate);
          if (
            !osmQuery &&
            ['www.openstreetmap.org', 'openstreetmap.org'].includes(new URL(linkCandidate).hostname)
          ) {
            throw new Error(
              'Tautan OpenStreetMap belum memuat penanda titik. Salin tautan dengan penanda lokasi, atau cari nama tempatnya.',
            );
          }
          result = osmQuery
            ? { point: null, query: osmQuery }
            : await this.maps.resolveLink(linkCandidate);
        }
        if (sequence !== this.sequence) return;
        if (result.point) {
          this.choose({
            id: 'maps-link',
            label: linkCandidate,
            address: linkCandidate,
            point: result.point,
          });
          return;
        }
        if (!result.query) {
          throw new Error(
            'Tautan belum memberikan lokasi. Pilih tautan tempat, bukan tampilan peta.',
          );
        }
        query = result.query;
      }
      const config = await this.maps.load();
      if (!config.searchEnabled) {
        throw new Error(`Layanan pencarian alamat belum tersedia. ${this.fallbackHint()}`);
      }
      const regionHint = this.regionHint();
      const results =
        mode === 'autocomplete' || regionHint
          ? await this.maps.search(query, {
              ...(mode === 'autocomplete' ? { mode: 'autocomplete' } : {}),
              ...(regionHint ? { regionHint } : {}),
            })
          : await this.maps.search(query);
      if (sequence !== this.sequence) return;
      this.results.set(results);
      if (!results.length) {
        if (mode === 'autocomplete') {
          this.hint.set(
            'Belum ada saran otomatis. Tambahkan nama kota/kecamatan atau tempel tautan Google Maps.',
          );
        } else {
          this.error.set(
            'Lokasi tidak ditemukan. Coba alamat yang lebih lengkap atau tempel tautan Google Maps.',
          );
        }
      }
    } catch (error) {
      if (sequence === this.sequence) {
        const apiMessage = (error as { error?: { message?: string } })?.error?.message;
        const message = apiMessage || (error instanceof Error ? error.message : '');
        const fallback = `Pencarian lokasi gagal. ${this.fallbackHint()}`;
        const resolved =
          message && !/^(Http failure|Failed to fetch|NetworkError)/i.test(message)
            ? message
            : fallback;
        if (mode === 'autocomplete' && !linkCandidate) {
          this.hint.set(resolved);
        } else {
          this.error.set(resolved);
        }
      }
    } finally {
      if (sequence === this.sequence) this.busy.set(false);
    }
  }

  choose(place: PlaceResult): void {
    this.clearTimer();
    if (this.disabled()) return;
    this.sequence++;
    this.busy.set(false);
    this.query.set(place.label);
    this.results.set([]);
    this.error.set(null);
    this.hint.set(null);
    this.selected.emit(place);
  }
}
