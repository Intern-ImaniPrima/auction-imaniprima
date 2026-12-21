import { Injectable, Injector, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import OlMap from 'ol/Map';
import Control from 'ol/control/Control';
import TileLayer from 'ol/layer/Tile';
import Google from 'ol/source/Google';
import OSM from 'ol/source/OSM';
import ImageTile from 'ol/ImageTile';
import { environment } from '../../environments/environment';
import { ApiClientService } from './api-client.service';
import { MapPoint } from './models';
import { RegionAddress } from './region-address';

export interface MapConfiguration {
  provider: 'google' | 'osm';
  browserKey: string | null;
  searchEnabled: boolean;
}
export interface PlaceResult {
  id: string;
  label: string;
  address: string;
  point: MapPoint;
  streetHint?: string;
}
export interface ResolvedMapAddress {
  point: MapPoint;
  label: string | null;
  address: Partial<RegionAddress> | null;
}

@Injectable({ providedIn: 'root' })
export class MapServices {
  private readonly injector = inject(Injector);
  readonly configuration = signal<MapConfiguration>({
    provider: 'osm',
    browserKey: null,
    searchEnabled: false,
  });
  private loading: Promise<MapConfiguration> | null = null;
  readonly error = signal<string | null>(null);

  load(): Promise<MapConfiguration> {
    if (!this.loading) {
      this.loading = this.fetchConfiguration().then((config) => {
        // A temporary outage or newly enabled provider must be recoverable without a reload.
        if (!config.searchEnabled) this.loading = null;
        return config;
      });
    }
    return this.loading;
  }

  private async fetchConfiguration(): Promise<MapConfiguration> {
    try {
      const response = await fetch(`${environment.apiBaseUrl}/meta/maps/config`, {
        cache: 'no-store',
        signal: AbortSignal.timeout(8000),
      });
      if (!response.ok) return this.configuration();
      const body = await response.json();
      if (
        (body.data?.provider === 'osm' ||
          (body.data?.provider === 'google' && typeof body.data.browserKey === 'string')) &&
        typeof body.data.searchEnabled === 'boolean'
      ) {
        this.configuration.set(body.data);
      }
    } catch {
      /* Offline and unconfigured installations keep the existing map. */
    }
    return this.configuration();
  }

  basemap(): TileLayer<OSM | Google> {
    return new TileLayer<OSM | Google>({
      source: new OSM({
        tileLoadFunction: (tile, src) => {
          const image = (tile as ImageTile).getImage() as HTMLImageElement;
          image.referrerPolicy = 'strict-origin-when-cross-origin';
          image.src = src;
        },
      }),
      className: 'basemap-layer',
    });
  }

  attach(map: OlMap, layer: TileLayer<OSM | Google>): () => void {
    let disposed = false;
    let google: Google | null = null;
    let logo: Control | null = null;
    void this.load().then((config) => {
      if (disposed || config.provider !== 'google' || !config.browserKey) return;
      google = new Google({
        key: config.browserKey,
        language: 'id-ID',
        region: 'ID',
        attributionsCollapsible: false,
      });
      google.on('change', () => {
        if (disposed) return;
        this.error.set(
          google?.getState() === 'error'
            ? 'Peta Google belum dapat dimuat. Periksa koneksi dan konfigurasi layanan peta.'
            : null,
        );
      });
      layer.setSource(google);
      // Google basemaps must not inherit the OSM dark-mode image filter.
      const target = map.getTargetElement();
      target?.classList.add('google-basemap');
      const element = document.createElement('img');
      element.src =
        'https://developers.google.com/static/maps/documentation/images/google_on_white.png';
      element.alt = 'Google Maps';
      element.style.cssText =
        'position:absolute;bottom:6px;left:6px;max-width:80px;pointer-events:none';
      logo = new Control({ element });
      map.addControl(logo);
    });
    return () => {
      disposed = true;
      if (logo) map.removeControl(logo);
      google?.dispose();
    };
  }

  search(
    query: string,
    options?: { mode?: 'autocomplete' | 'search'; regionHint?: string | null },
  ): Promise<PlaceResult[]> {
    let url = `/meta/maps/search?query=${encodeURIComponent(query)}`;
    if (options?.mode) url += `&mode=${encodeURIComponent(options.mode)}`;
    if (options?.regionHint) url += `&regionHint=${encodeURIComponent(options.regionHint)}`;
    return firstValueFrom(this.injector.get(ApiClientService).get<PlaceResult[]>(url));
  }

  resolveLink(url: string): Promise<{ point: MapPoint | null; query: string | null }> {
    return firstValueFrom(
      this.injector
        .get(ApiClientService)
        .get<{ point: MapPoint | null; query: string | null }>(
          `/meta/maps/resolve-link?url=${encodeURIComponent(url)}`,
        ),
    );
  }

  reverse(point: MapPoint): Promise<ResolvedMapAddress> {
    return firstValueFrom(
      this.injector
        .get(ApiClientService)
        .get<ResolvedMapAddress>(
          `/meta/maps/reverse?latitude=${point.latitude}&longitude=${point.longitude}`,
        ),
    );
  }
}

export function googleMapsLink(point: MapPoint): string {
  return `https://www.google.com/maps/search/?api=1&query=${point.latitude},${point.longitude}`;
}
