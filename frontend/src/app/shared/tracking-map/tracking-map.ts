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
  untracked,
  viewChild,
} from '@angular/core';
import OlMap from 'ol/Map';
import View from 'ol/View';
import Feature from 'ol/Feature';
import LineString from 'ol/geom/LineString';
import Point from 'ol/geom/Point';
import TileLayer from 'ol/layer/Tile';
import VectorLayer from 'ol/layer/Vector';
import VectorSource from 'ol/source/Vector';
import OSM from 'ol/source/OSM';
import ImageTile from 'ol/ImageTile';
import { boundingExtent } from 'ol/extent';
import { fromLonLat, toLonLat } from 'ol/proj';
import { Circle, Fill, Stroke, Style, Text } from 'ol/style';

import { ThemeService } from '../../core/theme.service';

export interface TrackingMapPoint {
  id: string;
  longitude: number;
  latitude: number;
  label: string;
  paused?: boolean;
}

export interface TrackingMapRoute {
  id: string;
  coordinates: [number, number][];
}

// Map of simulated unit positions. The markers move only when new frames arrive; the page
// around it says what the positions are and lists them for keyboard and screen-reader users.
@Component({
  selector: 'app-tracking-map',
  template: `<div #canvas class="tracking-map-canvas" [attr.aria-label]="ariaLabel()"></div>`,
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

  readonly pointSelected = output<string>();
  readonly mapClicked = output<[number, number]>();

  private readonly theme = inject(ThemeService);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly canvas = viewChild.required<ElementRef<HTMLElement>>('canvas');
  private readonly pointSource = new VectorSource<Feature<Point>>();
  private readonly routeSource = new VectorSource<Feature<LineString>>();
  private colors = { brand: '#1c5d58', surface: '#ffffff', text: '#142421', muted: '#7b8784' };
  private map: OlMap | null = null;
  // The view frames the units once per set of units; after that the user's zoom is kept.
  private framedKey = '';

  constructor() {
    afterNextRender(() => {
      this.readColors();
      this.map = new OlMap({
        target: this.canvas().nativeElement,
        layers: [
          new TileLayer({ source: osmSource(), className: 'basemap-layer' }),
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
      this.map.on('singleclick', (event) => {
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
      this.map.on('pointermove', (event) => {
        const hit = this.map?.hasFeatureAtPixel(event.pixel, { hitTolerance: 4 });
        this.canvas().nativeElement.style.cursor = this.drawing()
          ? 'crosshair'
          : hit
            ? 'pointer'
            : '';
      });
      this.render();
    });
    inject(DestroyRef).onDestroy(() => this.map?.setTarget(undefined));

    effect(() => {
      this.points();
      this.routes();
      this.selectedId();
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
        });
        return feature;
      }),
    );
    this.frame();
  }

  private frame(): void {
    if (!this.map?.getSize()) return;
    const key = [
      ...this.points().map((point) => point.id),
      ...this.routes().map((route) => `${route.id}:${route.coordinates.length}`),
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
  }

  private routeStyle(): Style {
    return new Style({
      stroke: new Stroke({ color: this.colors.muted, width: 3, lineDash: [8, 6] }),
    });
  }

  // A paused unit is drawn hollow so the state does not rest on colour alone.
  private pointStyle(feature: Feature<Point>): Style {
    const paused = feature.get('paused') as boolean;
    const selected = feature.get('unitId') === this.selectedId();
    return new Style({
      image: new Circle({
        radius: selected ? 11 : 9,
        fill: new Fill({ color: paused ? this.colors.surface : this.colors.brand }),
        stroke: new Stroke({
          color: paused ? this.colors.brand : this.colors.surface,
          width: selected ? 4 : 3,
        }),
      }),
      zIndex: selected ? 2 : 1,
    });
  }

  private labelStyle(feature: Feature<Point>): Style {
    return new Style({
      text: new Text({
        text: feature.get('label') as string,
        offsetY: 22,
        font: '600 14px sans-serif',
        fill: new Fill({ color: this.colors.text }),
        stroke: new Stroke({ color: this.colors.surface, width: 3 }),
      }),
      zIndex: feature.get('unitId') === this.selectedId() ? 2 : 1,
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

function round(value: number): number {
  return Math.round(value * 100000) / 100000;
}
