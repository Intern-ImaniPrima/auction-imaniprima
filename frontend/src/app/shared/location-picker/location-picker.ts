import {
  Component,
  DestroyRef,
  ElementRef,
  ViewEncapsulation,
  afterNextRender,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import OlMap from 'ol/Map';
import View from 'ol/View';
import Feature from 'ol/Feature';
import Collection from 'ol/Collection';
import Point from 'ol/geom/Point';
import TileLayer from 'ol/layer/Tile';
import VectorLayer from 'ol/layer/Vector';
import VectorSource from 'ol/source/Vector';
import OSM from 'ol/source/OSM';
import ImageTile from 'ol/ImageTile';
import Translate from 'ol/interaction/Translate';
import { defaults as defaultInteractions } from 'ol/interaction/defaults';
import { fromLonLat, toLonLat } from 'ol/proj';
import { Circle, Fill, Stroke, Style } from 'ol/style';

import { ListingLocationMode, MapPoint } from '../../core/models';
import { RegionAddress } from '../../core/region-address';
import { regionArea } from '../../core/listing-location';
import { ThemeService } from '../../core/theme.service';

const INDONESIA_CENTER: [number, number] = [118, -2.5];
const PIN_ZOOM = 16;
const AREA_ZOOM = 12;
// A few failed tiles happen on a flaky line; this many in a row with none loaded means no map.
const TILE_FAILURES_BEFORE_NOTICE = 4;

function rounded(value: number): number {
  return Math.round(value * 1e6) / 1e6;
}

export function samePoint(a: MapPoint | null, b: MapPoint | null): boolean {
  if (!a || !b) return a === b;
  return (
    rounded(a.latitude) === rounded(b.latitude) && rounded(a.longitude) === rounded(b.longitude)
  );
}

export function parsePoint(latitude: string, longitude: string): MapPoint | null {
  if (!latitude.trim() || !longitude.trim()) return null;
  const lat = Number(latitude.replace(',', '.'));
  const lon = Number(longitude.replace(',', '.'));
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  if (lat < -90 || lat > 90 || lon < -180 || lon > 180) return null;
  return { latitude: rounded(lat), longitude: rounded(lon) };
}

// Fixed or moving, plus the Seller's own pin. The region of the address only centres the map;
// a pin is stored only after the Seller confirms it, never a region centre on its own.
@Component({
  selector: 'app-location-picker',
  imports: [RouterLink],
  templateUrl: './location-picker.html',
  styleUrl: './location-picker.scss',
  encapsulation: ViewEncapsulation.None,
})
export class LocationPicker {
  readonly mode = input<ListingLocationMode>('FIXED');
  readonly point = input<MapPoint | null>(null);
  readonly address = input<RegionAddress | null>(null);
  readonly disabled = input(false);

  readonly modeChange = output<ListingLocationMode>();
  readonly pointChange = output<MapPoint | null>();

  private readonly theme = inject(ThemeService);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly canvas = viewChild<ElementRef<HTMLElement>>('canvas');

  readonly draft = signal<MapPoint | null>(null);
  readonly latitudeText = signal('');
  readonly longitudeText = signal('');
  readonly coordinateError = signal<string | null>(null);
  readonly tilesFailed = signal(false);
  readonly locating = signal(false);
  readonly locateError = signal<string | null>(null);
  // The region the confirmed pin was checked against; a different region asks for a new look.
  private readonly checkedRegion = signal<string | null>(null);

  readonly unconfirmed = computed(() => !samePoint(this.draft(), this.point()));
  readonly recheck = computed(() => {
    const region = this.regionCode();
    const checked = this.checkedRegion();
    return Boolean(this.point() && region && checked && region !== checked);
  });
  readonly status = computed(() => {
    if (this.unconfirmed()) return 'Titik baru belum dikonfirmasi.';
    const point = this.point();
    if (!point) return 'Belum ada titik. Klik peta atau isi koordinat.';
    return `Titik terpilih: ${point.latitude.toFixed(6)}, ${point.longitude.toFixed(6)}`;
  });

  private readonly regionCode = computed(() => {
    const address = this.address();
    return address?.regencyCode || address?.provinceCode || null;
  });

  private map: OlMap | null = null;
  private readonly pinFeature = new Feature<Point>();
  private readonly pinSource = new VectorSource<Feature<Point>>();
  private readonly baseSource = osmSource();
  private tileFailures = 0;
  private brand = '#1c5d58';
  private surface = '#ffffff';

  constructor() {
    // The saved pin is the starting draft, also when the page reloads the listing.
    effect(() => {
      const point = this.point();
      untracked(() => {
        this.draft.set(point);
        this.fillInputs(point);
        if (point && !this.checkedRegion()) this.checkedRegion.set(this.regionCode());
        this.showDraft(point ? 'pin' : 'region');
      });
    });
    effect(() => {
      const region = this.regionCode();
      untracked(() => {
        // A saved pin and the saved address arrive together; that pairing counts as checked.
        if (this.point() && !this.checkedRegion() && region) this.checkedRegion.set(region);
        if (!this.draft()) this.showDraft('region');
      });
    });
    effect(() => {
      this.theme.resolved();
      requestAnimationFrame(() => {
        this.readColors();
        this.pinSource.changed();
      });
    });

    afterNextRender(() => {
      const canvas = this.canvas()?.nativeElement;
      if (!canvas) return;
      this.readColors();
      this.baseSource.on('tileloaderror', () => {
        this.tileFailures += 1;
        if (this.tileFailures >= TILE_FAILURES_BEFORE_NOTICE) this.tilesFailed.set(true);
      });
      this.baseSource.on('tileloadend', () => {
        this.tileFailures = 0;
        this.tilesFailed.set(false);
      });
      this.pinSource.addFeature(this.pinFeature);
      const translate = new Translate({ features: new Collection([this.pinFeature]) });
      translate.on('translateend', () => {
        const geometry = this.pinFeature.getGeometry();
        if (geometry) this.setDraftFromCoordinate(geometry.getCoordinates());
      });
      this.map = new OlMap({
        target: canvas,
        // Arrow keys pan and +/- zoom while the map has focus.
        keyboardEventTarget: canvas,
        interactions: defaultInteractions().extend([translate]),
        layers: [
          new TileLayer({ source: this.baseSource, className: 'basemap-layer' }),
          new VectorLayer({ source: this.pinSource, style: () => this.pinStyle() }),
        ],
        view: new View({
          center: fromLonLat(INDONESIA_CENTER),
          zoom: 4.6,
          minZoom: 3,
          maxZoom: 19,
        }),
      });
      this.map.on('singleclick', (event) => {
        if (this.disabled()) return;
        this.setDraftFromCoordinate(event.coordinate);
      });
      this.showDraft(this.draft() ? 'pin' : 'region');
    });
    inject(DestroyRef).onDestroy(() => this.map?.setTarget(undefined));
  }

  chooseMode(mode: ListingLocationMode): void {
    if (this.disabled() || mode === this.mode()) return;
    this.modeChange.emit(mode);
  }

  setLatitude(value: string): void {
    this.latitudeText.set(value);
  }

  setLongitude(value: string): void {
    this.longitudeText.set(value);
  }

  applyCoordinates(): void {
    const point = parsePoint(this.latitudeText(), this.longitudeText());
    if (!point) {
      this.coordinateError.set(
        'Isi latitude -90 sampai 90 dan longitude -180 sampai 180, misalnya -6.175392 dan 106.827153.',
      );
      return;
    }
    this.coordinateError.set(null);
    this.draft.set(point);
    this.showDraft('pin');
  }

  // For keyboard users: pan with the arrow keys, then drop the pin where the crosshair is.
  pinAtCenter(): void {
    const center = this.map?.getView().getCenter();
    if (center) this.setDraftFromCoordinate(center);
  }

  locateMe(): void {
    if (!('geolocation' in navigator)) {
      this.locateError.set('Browser ini tidak menyediakan lokasi. Pilih titik di peta.');
      return;
    }
    this.locating.set(true);
    this.locateError.set(null);
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        this.locating.set(false);
        this.draft.set({
          latitude: rounded(coords.latitude),
          longitude: rounded(coords.longitude),
        });
        this.fillInputs(this.draft());
        this.showDraft('pin');
      },
      () => {
        this.locating.set(false);
        this.locateError.set('Lokasi perangkat tidak dapat dibaca. Pilih titik di peta.');
      },
      { enableHighAccuracy: true, timeout: 10000 },
    );
  }

  centerOnRegion(): void {
    this.showDraft('region');
  }

  confirm(): void {
    if (this.disabled() || !this.unconfirmed()) return;
    this.checkedRegion.set(this.draft() ? this.regionCode() : null);
    this.pointChange.emit(this.draft());
  }

  // The current pin still fits the new region: keep it and stop asking.
  confirmAfterRecheck(): void {
    this.checkedRegion.set(this.regionCode());
  }

  discard(): void {
    this.draft.set(this.point());
    this.fillInputs(this.point());
    this.coordinateError.set(null);
    this.showDraft(this.point() ? 'pin' : 'region');
  }

  remove(): void {
    if (this.disabled()) return;
    this.draft.set(null);
    this.fillInputs(null);
    this.checkedRegion.set(null);
    this.pointChange.emit(null);
    this.showDraft('region');
  }

  retryTiles(): void {
    this.tileFailures = 0;
    this.tilesFailed.set(false);
    this.baseSource.refresh();
  }

  private setDraftFromCoordinate(coordinate: number[]): void {
    const [longitude, latitude] = toLonLat(coordinate);
    const point = { latitude: rounded(latitude), longitude: rounded(longitude) };
    this.draft.set(point);
    this.fillInputs(point);
    this.coordinateError.set(null);
    this.showDraft('pin', false);
  }

  private fillInputs(point: MapPoint | null): void {
    this.latitudeText.set(point ? String(point.latitude) : '');
    this.longitudeText.set(point ? String(point.longitude) : '');
  }

  // Draws the draft pin; "region" frames the address area when there is no pin to frame.
  private showDraft(frame: 'pin' | 'region', move = true): void {
    const draft = this.draft();
    this.pinFeature.setGeometry(
      draft ? new Point(fromLonLat([draft.longitude, draft.latitude])) : undefined,
    );
    const view = this.map?.getView();
    if (!view || !move) return;
    if (frame === 'pin' && draft) {
      view.animate({
        center: fromLonLat([draft.longitude, draft.latitude]),
        zoom: Math.max(view.getZoom() ?? 0, PIN_ZOOM),
        duration: 250,
      });
      return;
    }
    const area =
      regionArea(this.address()?.regencyCode) || regionArea(this.address()?.provinceCode);
    if (area)
      view.animate({ center: fromLonLat([area.lon, area.lat]), zoom: AREA_ZOOM, duration: 250 });
  }

  private readColors(): void {
    const styles = getComputedStyle(this.host.nativeElement);
    this.brand = styles.getPropertyValue('--color-brand').trim() || this.brand;
    this.surface = styles.getPropertyValue('--color-surface').trim() || this.surface;
  }

  private pinStyle(): Style {
    return new Style({
      image: new Circle({
        radius: 10,
        fill: new Fill({ color: this.brand }),
        stroke: new Stroke({ color: this.surface, width: 3 }),
      }),
    });
  }
}

// OpenStreetMap's tile policy requires a Referer; the production nginx sends none by default.
function osmSource(): OSM {
  return new OSM({
    attributions:
      '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    tileLoadFunction: (tile, src) => {
      const image = (tile as ImageTile).getImage() as HTMLImageElement;
      image.referrerPolicy = 'strict-origin-when-cross-origin';
      image.src = src;
    },
  });
}
