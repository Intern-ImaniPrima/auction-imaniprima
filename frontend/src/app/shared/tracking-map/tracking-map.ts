import {
  Component,
  DestroyRef,
  ElementRef,
  ViewEncapsulation,
  afterNextRender,
  effect,
  inject,
  input,
  output,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import OlMap from 'ol/Map';
import View from 'ol/View';
import Feature from 'ol/Feature';
import LineString from 'ol/geom/LineString';
import Point from 'ol/geom/Point';
import VectorLayer from 'ol/layer/Vector';
import VectorSource from 'ol/source/Vector';
import { boundingExtent } from 'ol/extent';
import { fromLonLat, toLonLat } from 'ol/proj';
import { Circle, Fill, Icon, Stroke, Style, Text } from 'ol/style';

import { ThemeService } from '../../core/theme.service';
import { MapServices } from '../../core/map-services';
import { DeviceLocation } from '../../core/device-location';
import { guardMapClicks } from '../../core/map-click-guard';
import { TrackingVehicleKind, drawTrackingVehicleIcon } from '../../core/tracking-marker-icon';
import { AppIcon } from '../icon/icon';

export interface TrackingMapPoint {
  id: string;
  longitude: number;
  latitude: number;
  label: string;
  paused?: boolean;
  vehicleKind?: TrackingVehicleKind;
}

export interface TrackingMapRoute {
  id: string;
  coordinates: [number, number][];
}

// Map of simulated unit positions. The markers move only when new frames arrive; the page
// around it says what the positions are and lists them for keyboard and screen-reader users.
@Component({
  selector: 'app-tracking-map',
  imports: [AppIcon],
  providers: [DeviceLocation],
  template: `
    <div class="tracking-map-toolbar">
      <button type="button" (click)="locate()">
        <svg iconMapPin size="18"></svg>
        {{ device.active() ? 'Pusatkan perangkat saya' : 'Lokasi perangkat saya' }}
      </button>
      @if (device.active()) {
        <button type="button" (click)="device.stop()">Hentikan lokasi</button>
      }
    </div>
    @if (device.position(); as position) {
      <p class="device-location-status" role="status">
        Lokasi perangkat Anda · akurasi ±{{ position.accuracy.toFixed(0) }} m. Bukan posisi armada.
      </p>
    }
    @if (device.error()) {
      <p class="device-location-error" role="alert">{{ device.error() }}</p>
    }
    @if (maps.error()) {
      <p class="device-location-error" role="alert">{{ maps.error() }}</p>
    }
    <div #canvas class="tracking-map-canvas" [attr.aria-label]="ariaLabel()"></div>
  `,
  styleUrl: './tracking-map.scss',
  encapsulation: ViewEncapsulation.None,
})
export class TrackingMap {
  readonly points = input<TrackingMapPoint[]>([]);
  readonly routes = input<TrackingMapRoute[]>([]);
  readonly selectedId = input<string | null>(null);
  readonly ariaLabel = input('Peta simulasi posisi unit');
  // When set, a click on the map reports its coordinate instead of selecting a unit.
  readonly drawing = input(false);
  readonly editableRouteId = input<string | null>(null);

  readonly pointSelected = output<string>();
  readonly mapClicked = output<[number, number]>();
  readonly routePointRemoved = output<{ routeId: string; index: number }>();

  private readonly theme = inject(ThemeService);
  readonly maps = inject(MapServices);
  readonly device = inject(DeviceLocation);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly canvas = viewChild.required<ElementRef<HTMLElement>>('canvas');
  private readonly pointSource = new VectorSource<Feature<Point>>();
  private readonly routeSource = new VectorSource<Feature<LineString>>();
  private readonly vehicleIcons = new Map<string, Icon>();
  private colors = { brand: '#1c5d58', surface: '#ffffff', text: '#142421', muted: '#7b8784' };
  private map: OlMap | null = null;
  private disposeProvider = () => {};
  private disposeClicks = () => {};
  private readonly mapReady = signal(false);
  private centeredDevice = false;
  // The view frames the units once per set of units; after that the user's zoom is kept.
  private framedKey = '';

  constructor() {
    afterNextRender(() => {
      this.readColors();
      const basemap = this.maps.basemap();
      this.map = new OlMap({
        moveTolerance: 6,
        target: this.canvas().nativeElement,
        layers: [
          basemap,
          new VectorLayer({ source: this.routeSource, style: () => this.routeStyle() }),
          new VectorLayer({
            source: this.pointSource,
            style: (feature) => this.pointStyle(feature as Feature<Point>),
          }),
          // Labels sit in their own layer that hides a label colliding with another, so units
          // close together keep both markers and stay readable; the list names every unit.
          new VectorLayer({
            source: this.pointSource,
            style: (feature) => this.labelStyle(feature as Feature<Point>),
            declutter: true,
          }),
        ],
        view: new View({ center: fromLonLat([118, -2.5]), zoom: 4.6, minZoom: 3, maxZoom: 17 }),
      });
      this.disposeProvider = this.maps.attach(this.map, basemap);
      const viewport = this.map.getViewport() ?? this.canvas().nativeElement;
      const clickGuard = guardMapClicks(viewport);
      let lastRemoval: { x: number; y: number; time: number } | null = null;
      const selectPoint = (event: MouseEvent) => {
        if (
          !this.editableRouteId() ||
          !clickGuard.allows() ||
          (event.target as Element)?.closest('.ol-control')
        )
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
        const point = this.editablePointAtPixel(pixel);
        if (point) {
          lastRemoval = { x: event.clientX, y: event.clientY, time: event.timeStamp };
          this.routePointRemoved.emit(point);
        } else if (this.drawing() && event.detail <= 1) {
          const coordinate = this.map?.getCoordinateFromPixel(pixel);
          if (coordinate) {
            const [lon, lat] = toLonLat(coordinate);
            this.mapClicked.emit([round(lon), round(lat)]);
          }
        }
      };
      viewport.addEventListener('click', selectPoint);
      this.disposeClicks = () => {
        clickGuard.dispose();
        viewport.removeEventListener('click', selectPoint);
      };
      this.mapReady.set(true);
      this.map.on('singleclick', (event) => {
        if (!clickGuard.allows()) return;
        if (this.editableRouteId()) return;
        if (this.drawing()) {
          const [longitude, latitude] = toLonLat(event.coordinate);
          this.mapClicked.emit([round(longitude), round(latitude)]);
          return;
        }
        const hit = this.map?.forEachFeatureAtPixel(event.pixel, (feature) => feature, {
          hitTolerance: 4,
        });
        const id = hit?.get('unitId') as string | undefined;
        if (id) this.pointSelected.emit(id);
      });
      this.map.on('dblclick', (event) => {
        if (!clickGuard.allows() || !this.editableRouteId()) return;
        event.preventDefault();
        return false;
      });
      this.map.on('pointermove', (event) => {
        const hit = this.map?.hasFeatureAtPixel(event.pixel, { hitTolerance: 4 });
        this.canvas().nativeElement.style.cursor = this.editablePointAtPixel(event.pixel)
          ? 'pointer'
          : this.drawing()
            ? 'crosshair'
            : hit
              ? 'pointer'
              : '';
      });
      this.render();
    });
    inject(DestroyRef).onDestroy(() => {
      this.disposeClicks();
      this.disposeProvider();
      this.map?.setTarget(undefined);
    });

    effect(() => {
      this.points();
      this.routes();
      this.selectedId();
      this.editableRouteId();
      this.device.position();
      this.mapReady();
      untracked(() => this.render());
    });
    effect(() => {
      this.theme.resolved();
      requestAnimationFrame(() => {
        this.readColors();
        this.pointSource.changed();
        this.routeSource.changed();
      });
    });
  }

  locate(): void {
    const position = this.device.position();
    if (position) this.centerOnPoint([position.longitude, position.latitude]);
    else {
      this.centeredDevice = false;
      this.device.start();
    }
  }

  centerOnPoint(point: [number, number]): void {
    this.map?.getView().animate({ center: fromLonLat(point), zoom: 15, duration: 200 });
  }

  private editablePointAtPixel(pixel: number[]): { routeId: string; index: number } | undefined {
    const editable = this.editableRouteId();
    if (!editable) return undefined;
    const route = this.routes().find((item) => item.id === editable);
    let closest = 16;
    let found: { routeId: string; index: number } | undefined;
    route?.coordinates.forEach((coordinate, index) => {
      const position = this.map?.getPixelFromCoordinate(fromLonLat(coordinate));
      if (!position) return;
      const distance = Math.hypot(position[0] - pixel[0], position[1] - pixel[1]);
      if (distance <= closest) {
        closest = distance;
        found = { routeId: editable, index };
      }
    });
    return found;
  }

  // Frames every unit and route again, for the "show all" control of the page.
  frameAll(): void {
    this.framedKey = '';
    this.render();
  }

  private render(): void {
    this.routeSource.clear();
    this.routeSource.addFeatures(
      this.routes()
        .filter((route) => route.coordinates.length >= 2)
        .map(
          (route) =>
            new Feature({
              geometry: new LineString(route.coordinates.map((point) => fromLonLat(point))),
            }),
        ),
    );
    this.pointSource.clear();
    this.pointSource.addFeatures(
      this.points().map((point) => {
        const feature = new Feature({
          geometry: new Point(fromLonLat([point.longitude, point.latitude])),
        });
        feature.setProperties({
          unitId: point.id,
          label: point.label,
          paused: Boolean(point.paused),
          vehicleKind: point.vehicleKind ?? 'default',
        });
        return feature;
      }),
    );
    if (!this.drawing()) this.frame();
    for (const route of this.routes()) {
      route.coordinates.forEach((coordinate, index) => {
        const marker = new Feature({ geometry: new Point(fromLonLat(coordinate)) });
        marker.setProperties({
          label:
            index === 0
              ? 'Awal'
              : index === route.coordinates.length - 1
                ? 'Tujuan'
                : `Titik ${index + 1}`,
          routePoint: true,
          routeId: route.id,
          routeIndex: index,
        });
        this.pointSource.addFeature(marker);
      });
    }
    const device = this.device.position();
    if (device) {
      const marker = new Feature({
        geometry: new Point(fromLonLat([device.longitude, device.latitude])),
      });
      marker.setProperties({ label: 'Lokasi perangkat Anda', device: true });
      this.pointSource.addFeature(marker);
      if (!this.centeredDevice) {
        this.centerOnPoint([device.longitude, device.latitude]);
        this.centeredDevice = true;
      }
    }
  }

  private frame(): void {
    if (!this.map?.getSize()) return;
    const key = [
      ...this.points().map((point) => point.id),
      ...this.routes().map((route) =>
        route.id === this.editableRouteId() ? route.id : `${route.id}:${route.coordinates.length}`,
      ),
    ].join('|');
    if (!key || key === this.framedKey) return;
    this.framedKey = key;
    const coordinates = [
      ...this.points().map((point) => fromLonLat([point.longitude, point.latitude])),
      ...this.routes().flatMap((route) => route.coordinates.map((point) => fromLonLat(point))),
    ];
    this.map.getView().fit(boundingExtent(coordinates), {
      padding: [48, 48, 48, 48],
      maxZoom: 14,
    });
  }

  private readColors(): void {
    const styles = getComputedStyle(this.host.nativeElement);
    const token = (name: string, fallback: string) =>
      styles.getPropertyValue(name).trim() || fallback;
    this.colors = {
      brand: token('--color-brand', this.colors.brand),
      surface: token('--color-surface', this.colors.surface),
      text: token('--color-text', this.colors.text),
      muted: token('--color-text-secondary', this.colors.muted),
    };
    this.vehicleIcons.clear();
  }

  private routeStyle(): Style {
    return new Style({
      stroke: new Stroke({ color: this.colors.muted, width: 3, lineDash: [8, 6] }),
    });
  }

  // A paused unit is drawn hollow so the state does not rest on colour alone.
  private pointStyle(feature: Feature<Point>): Style {
    const paused = Boolean(feature.get('paused'));
    const selected = feature.get('unitId') === this.selectedId();
    const isDevice = Boolean(feature.get('device'));
    const isRoutePoint = Boolean(feature.get('routePoint'));
    const kind = (feature.get('vehicleKind') as TrackingVehicleKind | undefined) ?? 'default';

    if (!isDevice && !isRoutePoint && (kind === 'ship' || kind === 'truck')) {
      const fill = kind === 'ship' ? '#0b6b8a' : this.colors.brand;
      const size = selected ? 36 : 32;
      const key = `${kind}|${selected}|${paused}|${fill}|${this.colors.surface}`;
      let icon = this.vehicleIcons.get(key);
      if (!icon) {
        icon = drawTrackingVehicleIcon({
          kind,
          fill,
          stroke: this.colors.surface,
          iconColor: '#ffffff',
          size,
          selected,
          paused,
        });
        this.vehicleIcons.set(key, icon);
      }
      return new Style({ image: icon, zIndex: selected ? 2 : 1 });
    }

    return new Style({
      image: new Circle({
        radius: selected ? 11 : 9,
        fill: new Fill({
          color: isDevice ? '#2563eb' : paused ? this.colors.surface : this.colors.brand,
        }),
        stroke: new Stroke({
          color: paused ? this.colors.brand : this.colors.surface,
          width: selected ? 4 : 3,
        }),
      }),
      zIndex: selected ? 2 : 1,
    });
  }

  private labelStyle(feature: Feature<Point>): Style {
    const kind = feature.get('vehicleKind') as TrackingVehicleKind | undefined;
    const offsetY = kind === 'ship' || kind === 'truck' ? 26 : 22;
    return new Style({
      text: new Text({
        text: feature.get('label') as string,
        offsetY,
        font: '600 14px sans-serif',
        fill: new Fill({ color: this.colors.text }),
        stroke: new Stroke({ color: this.colors.surface, width: 3 }),
      }),
      zIndex: feature.get('unitId') === this.selectedId() ? 2 : 1,
    });
  }
}

function round(value: number): number {
  return Math.round(value * 100000) / 100000;
}
