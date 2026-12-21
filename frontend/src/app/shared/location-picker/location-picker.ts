import { ButtonDirective } from '../button/button.directive';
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
import VectorLayer from 'ol/layer/Vector';
import VectorSource from 'ol/source/Vector';
import Translate from 'ol/interaction/Translate';
import { defaults as defaultInteractions } from 'ol/interaction/defaults';
import { fromLonLat, toLonLat } from 'ol/proj';
import { Circle, Fill, Stroke, Style } from 'ol/style';

import { ListingLocationMode, MapPoint } from '../../core/models';
import { RegionAddress } from '../../core/region-address';
import { regionArea } from '../../core/listing-location';
import { ThemeService } from '../../core/theme.service';
import { MapServices, PlaceResult, googleMapsLink } from '../../core/map-services';
import { guardMapClicks } from '../../core/map-click-guard';
import { PlaceSearch } from '../place-search/place-search';
import { parsePoint } from './point-input';
export { parsePoint } from './point-input';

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

// Fixed or moving, plus the Seller's own pin. The region of the address only centres the map;
// a pin is stored only after the Seller confirms it, never a region centre on its own.
@Component({
  selector: 'app-location-picker',
  imports: [RouterLink, PlaceSearch, ButtonDirective],
  templateUrl: './location-picker.html',
  styleUrl: './location-picker.scss',
  encapsulation: ViewEncapsulation.None,
})
export class LocationPicker {
  readonly mode = input<ListingLocationMode>('FIXED');
  readonly trackingEnabled = input(false);
  readonly point = input<MapPoint | null>(null);
  readonly address = input<RegionAddress | null>(null);
  readonly disabled = input(false);
  readonly showSearch = input(true);

  readonly modeChange = output<ListingLocationMode>();
  readonly pointChange = output<MapPoint | null>();
  readonly addressSuggested = output<Partial<RegionAddress>>();
  readonly resolvingAddress = signal(false);
  readonly addressNotice = signal<string | null>(null);
  readonly googleMapsLink = googleMapsLink;
  readonly maps = inject(MapServices);
  private addressSequence = 0;
  private locationSequence = 0;
  private disposed = false;
  private cleanupMap = () => {};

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
  readonly editingPin = signal(false);
  // The region the confirmed pin was checked against; a different region asks for a new look.
  private readonly checkedRegion = signal<string | null>(null);
  private syncCheckedRegionOnNextAddress = false;

  readonly unconfirmed = computed(() => !samePoint(this.draft(), this.point()));
  readonly confirmed = computed(() => Boolean(this.point()) && !this.unconfirmed());
  readonly recheck = computed(() => {
    const region = this.regionCode();
    const checked = this.checkedRegion();
    return Boolean(this.point() && region && checked && region !== checked);
  });
  readonly status = computed(() => {
    if (this.unconfirmed()) return 'Perubahan titik belum disimpan.';
    const point = this.point();
    if (!point) return 'Belum ada titik lokasi.';
    return `${point.latitude.toFixed(6)}, ${point.longitude.toFixed(6)}`;
  });

  private readonly regionCode = computed(() => {
    const address = this.address();
    return address?.regencyCode || address?.provinceCode || null;
  });

  private map: OlMap | null = null;
  private readonly pinFeature = new Feature<Point>();
  private readonly pinSource = new VectorSource<Feature<Point>>();
  private readonly basemap = this.maps.basemap();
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
        if (point && !this.checkedRegion() && !this.syncCheckedRegionOnNextAddress) {
          this.checkedRegion.set(this.regionCode());
        }
        this.showDraft(point ? 'pin' : 'region');
      });
    });
    effect(() => {
      const address = this.address();
      const region = address?.regencyCode || address?.provinceCode || null;
      untracked(() => {
        // A saved pin and the saved address arrive together; that pairing counts as checked.
        if (
          this.point() &&
          region &&
          (!this.checkedRegion() || this.syncCheckedRegionOnNextAddress)
        ) {
          this.checkedRegion.set(region);
          this.syncCheckedRegionOnNextAddress = false;
        }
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
      this.basemap.getSource()?.on('tileloaderror', () => {
        this.tileFailures += 1;
        if (this.tileFailures >= TILE_FAILURES_BEFORE_NOTICE) this.tilesFailed.set(true);
      });
      this.basemap.getSource()?.on('tileloadend', () => {
        this.tileFailures = 0;
        this.tilesFailed.set(false);
      });
      this.pinSource.addFeature(this.pinFeature);
      const translate = new Translate({ features: new Collection([this.pinFeature]) });
      translate.setActive(!this.disabled());
      translate.on('translateend', () => {
        const geometry = this.pinFeature.getGeometry();
        if (geometry) this.setDraftFromCoordinate(geometry.getCoordinates());
      });
      this.map = new OlMap({
        moveTolerance: 6,
        target: canvas,
        // Arrow keys pan and +/- zoom while the map has focus.
        keyboardEventTarget: canvas,
        interactions: defaultInteractions().extend([translate]),
        layers: [
          this.basemap,
          new VectorLayer({ source: this.pinSource, style: () => this.pinStyle() }),
        ],
        view: new View({
          center: fromLonLat(INDONESIA_CENTER),
          zoom: 4.6,
          minZoom: 3,
          maxZoom: 19,
        }),
      });
      const cleanupProvider = this.maps.attach(this.map, this.basemap);
      const guard = guardMapClicks(this.map.getViewport() ?? canvas);
      const viewport = this.map.getViewport() ?? canvas;
      let lastRemoval: { x: number; y: number; time: number } | null = null;
      const selectPin = (event: MouseEvent) => {
        if (this.disabled() || !guard.allows() || (event.target as Element)?.closest('.ol-control'))
          return;
        const touch = 'pointerType' in event && event.pointerType === 'touch';
        if (
          lastRemoval &&
          (event.detail > 1 || touch) &&
          event.timeStamp - lastRemoval.time < 800 &&
          Math.hypot(event.clientX - lastRemoval.x, event.clientY - lastRemoval.y) < 12
        )
          return;
        const pixel = this.map?.getEventPixel(event);
        if (!pixel) return;
        const draft = this.draft();
        const pin = draft
          ? this.map?.getPixelFromCoordinate(fromLonLat([draft.longitude, draft.latitude]))
          : null;
        if (pin && Math.hypot(pin[0] - pixel[0], pin[1] - pixel[1]) <= 16) {
          lastRemoval = { x: event.clientX, y: event.clientY, time: event.timeStamp };
          this.remove(false);
        } else if (event.detail <= 1) {
          const coordinate = this.map?.getCoordinateFromPixel(pixel);
          if (coordinate) this.setDraftFromCoordinate(coordinate);
        }
      };
      viewport.addEventListener('click', selectPin);
      this.cleanupMap = () => {
        cleanupProvider();
        guard.dispose();
        viewport.removeEventListener('click', selectPin);
      };
      this.map.on('dblclick', (event) => {
        if (this.disabled()) return;
        event.preventDefault();
        return false;
      });
      this.showDraft(this.draft() ? 'pin' : 'region');
    });
    inject(DestroyRef).onDestroy(() => {
      this.disposed = true;
      this.addressSequence++;
      this.locationSequence++;
      this.cleanupMap();
      this.map?.setTarget(undefined);
    });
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
    if (this.disabled()) return;
    const point = parsePoint(this.latitudeText(), this.longitudeText());
    if (!point) {
      this.coordinateError.set(
        'Isi latitude -90 sampai 90 dan longitude -180 sampai 180, misalnya -6.175392 dan 106.827153.',
      );
      return;
    }
    this.coordinateError.set(null);
    this.invalidateLookup();
    this.draft.set(point);
    this.showDraft('pin');
  }

  // For keyboard users: pan with the arrow keys, then drop the pin where the crosshair is.
  pinAtCenter(): void {
    if (this.disabled()) return;
    const center = this.map?.getView().getCenter();
    if (center) this.setDraftFromCoordinate(center);
  }

  locateMe(): void {
    if (this.disabled() || this.locating()) return;
    if (!('geolocation' in navigator)) {
      this.locateError.set('Browser ini tidak menyediakan lokasi. Pilih titik di peta.');
      return;
    }
    this.locating.set(true);
    const sequence = ++this.locationSequence;
    this.locateError.set(null);
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        if (this.disposed || sequence !== this.locationSequence || this.disabled()) return;
        this.locating.set(false);
        this.invalidateLookup();
        this.draft.set({
          latitude: rounded(coords.latitude),
          longitude: rounded(coords.longitude),
        });
        this.fillInputs(this.draft());
        this.showDraft('pin');
      },
      () => {
        if (this.disposed || sequence !== this.locationSequence) return;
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
    this.editingPin.set(false);
    this.syncCheckedRegionOnNextAddress = false;
    this.checkedRegion.set(this.draft() ? this.regionCode() : null);
    this.pointChange.emit(this.draft());
    void this.resolveAddress();
  }

  // The current pin still fits the new region: keep it and stop asking.
  confirmAfterRecheck(): void {
    this.syncCheckedRegionOnNextAddress = false;
    this.checkedRegion.set(this.regionCode());
  }

  discard(): void {
    this.invalidateLookup();
    this.locationSequence++;
    this.locating.set(false);
    this.editingPin.set(false);
    this.draft.set(this.point());
    this.fillInputs(this.point());
    this.coordinateError.set(null);
    this.showDraft(this.point() ? 'pin' : 'region');
  }

  remove(move = true): void {
    if (this.disabled()) return;
    this.invalidateLookup();
    this.locationSequence++;
    this.locating.set(false);
    this.editingPin.set(false);
    this.syncCheckedRegionOnNextAddress = false;
    this.draft.set(null);
    this.fillInputs(null);
    this.checkedRegion.set(null);
    this.pointChange.emit(null);
    this.showDraft('region', move);
  }

  retryTiles(): void {
    this.tileFailures = 0;
    this.tilesFailed.set(false);
    this.basemap.getSource()?.refresh();
  }

  startEditPin(): void {
    if (!this.disabled()) this.editingPin.set(true);
  }

  stopEditPin(): void {
    this.editingPin.set(false);
  }

  applyFromAddress(place: PlaceResult): void {
    if (this.disabled()) return;
    this.invalidateLookup();
    this.editingPin.set(false);
    this.checkedRegion.set(null);
    this.syncCheckedRegionOnNextAddress = true;
    this.draft.set(place.point);
    this.fillInputs(place.point);
    this.pointChange.emit(place.point);
    this.showDraft('pin');
  }

  choosePlace(place: PlaceResult): void {
    if (this.disabled()) return;
    this.invalidateLookup();
    this.draft.set(place.point);
    this.fillInputs(place.point);
    this.showDraft('pin');
  }

  private invalidateLookup(): void {
    this.addressSequence++;
    this.locationSequence++;
    this.locating.set(false);
    this.resolvingAddress.set(false);
    this.addressNotice.set(null);
  }

  async resolveAddress(): Promise<void> {
    const point = this.draft();
    if (!point || !this.maps.configuration().searchEnabled || this.disabled()) return;
    const sequence = ++this.addressSequence;
    this.resolvingAddress.set(true);
    this.addressNotice.set(null);
    try {
      const result = await this.maps.reverse(point);
      if (this.disposed || sequence !== this.addressSequence || this.disabled()) return;
      if (result.address) {
        this.addressSuggested.emit(result.address);
        this.addressNotice.set(
          result.address.villageCode
            ? 'Alamat dari titik peta terisi. Periksa nomor bangunan dan detail alamat.'
            : 'Sebagian wilayah belum cocok. Lengkapi pilihan wilayah dan periksa alamat.',
        );
      } else
        this.addressNotice.set(
          'Alamat wilayah belum ditemukan. Pilih wilayah dan isi alamat manual.',
        );
    } catch {
      if (!this.disposed && sequence === this.addressSequence)
        this.addressNotice.set(
          'Alamat titik belum dapat dibaca. Pilih wilayah dan isi alamat manual.',
        );
    } finally {
      if (sequence === this.addressSequence) this.resolvingAddress.set(false);
    }
  }

  private setDraftFromCoordinate(coordinate: number[]): void {
    if (this.disabled()) return;
    this.invalidateLookup();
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
