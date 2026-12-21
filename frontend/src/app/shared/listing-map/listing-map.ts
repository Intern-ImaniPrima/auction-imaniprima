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
import { Router } from '@angular/router';
import { AppIcon } from '../icon/icon';
import OlMap from 'ol/Map';
import View from 'ol/View';
import Feature from 'ol/Feature';
import Point from 'ol/geom/Point';
import VectorLayer from 'ol/layer/Vector';
import Cluster from 'ol/source/Cluster';
import VectorSource from 'ol/source/Vector';
import { MapServices } from '../../core/map-services';
import { boundingExtent } from 'ol/extent';
import { fromLonLat, transformExtent } from 'ol/proj';
import { Icon, Style } from 'ol/style';
import {
  Observable,
  Subscription,
  concatMap,
  forkJoin,
  from,
  map,
  mergeMap,
  of,
  toArray,
} from 'rxjs';

import { ListingArea, listingArea } from '../../core/listing-location';
import { Asset } from '../../core/models';
import {
  RentalApiService,
  RentalCatalogFilters,
  RentalCatalogListing,
  RentalCatalogPage,
} from '../../core/rental-api.service';
import { ThemeService } from '../../core/theme.service';
import { CatalogTrackingUnit, TrackingApiService } from '../../core/tracking-api.service';
import {
  ProductPinKind,
  TrackingVehicleKind,
  drawProductPinIcon,
  drawTrackingVehicleIcon,
  resolveProductPinKind,
  resolveTrackingVehicleKind,
} from '../../core/tracking-marker-icon';
import { pollWhileVisible } from '../../core/visible-polling';
import { RentalListingCard } from '../rental-listing-card/rental-listing-card';
import { Spinner } from '../spinner/spinner';

export interface MapListing {
  asset: Asset;
  price: number;
  currency?: string;
  availableFrom: string;
  slots: RentalCatalogListing['slots'];
}

interface AreaGroup {
  area: ListingArea;
  listings: MapListing[];
}

export interface MapCategory {
  key: string;
  name: string;
  count: number;
  slot: number;
}

// One arc of a marker's ring: the listings of one category under the marker.
export interface MarkerSlice {
  key: string;
  count: number;
  slot: number;
}

interface HoverTip {
  x: number;
  y: number;
  title: string;
  detail: string;
}

// The catalog API pages at 24 at most. Forty pages covers about a thousand listings; past that
// the map says how many it shows instead of silently dropping listings. Pages load six at a time.
const PAGE_LIMIT = 24;
const MAX_PAGES = 40;
const PAGE_CONCURRENCY = 6;
const INDONESIA = transformExtent([94.5, -11.5, 141.5, 6.5], 'EPSG:4326', 'EPSG:3857');
const AREA_ZOOM = 11;
const NO_CATEGORY = 'none';

// Categorical hues in fixed order (dataviz reference palette, light and dark steps). Categories
// past the eighth share the neutral colour; the number in each marker and the category list carry
// the information, the ring colours only show the mix.
const CATEGORY_COLORS = {
  light: ['#2a78d6', '#eb6834', '#1baf7a', '#eda100', '#e87ba4', '#008300', '#6250d6', '#e34948'],
  dark: ['#3987e5', '#d95926', '#199e70', '#c98500', '#d55181', '#008300', '#9085e9', '#e66767'],
};
const OTHER_COLOR = { light: '#7b8784', dark: '#8c9693' };
export const OTHER_SLOT = CATEGORY_COLORS.light.length;
const RING_WIDTH = 5;
// Simulated fleet positions: the catalog API pages at 50; four pages cover a demo fleet.
const FLEET_PAGE_LIMIT = 50;
const FLEET_MAX_PAGES = 4;
const FLEET_POLL_SECONDS = 5;
const WIDE_MAP = '(min-width: 760px)';
const FOCUS_PRIMARY_AREA = '(max-width: 1023px)';

export function markerRadius(total: number): number {
  return Math.min(30, 16 + Math.log2(total) * 3);
}

// Start and end angle of each category's arc, clockwise from 12 o'clock, sized by its share.
export function ringArcs(counts: number[]): [number, number][] {
  const total = counts.reduce((sum, count) => sum + count, 0);
  let start = -Math.PI / 2;
  return counts.map((count) => {
    const end = start + (count / total) * 2 * Math.PI;
    const arc: [number, number] = [start, end];
    start = end;
    return arc;
  });
}

@Component({
  selector: 'app-listing-map',
  imports: [RentalListingCard, AppIcon, Spinner],
  templateUrl: './listing-map.html',
  styleUrl: './listing-map.scss',
  // OpenLayers builds its controls outside Angular's templates, so the styles are global and
  // scoped by the element name instead.
  encapsulation: ViewEncapsulation.None,
})
export class ListingMap {
  readonly categoryChange = output<string | null>();
  // Catalog filters of the page around the map; paging is handled here.
  readonly filters = input<RentalCatalogFilters>({});
  readonly publicCatalog = input(false);
  readonly allowFleet = input(true);

  private readonly rentalApi = inject(RentalApiService);
  private readonly trackingApi = inject(TrackingApiService);
  private readonly router = inject(Router);
  private readonly theme = inject(ThemeService);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly mapElement = viewChild.required<ElementRef<HTMLElement>>('mapCanvas');

  readonly loading = signal(true);
  readonly error = signal<string | null>(null);
  readonly listings = signal<MapListing[]>([]);
  readonly total = signal(0);
  readonly selectedCodes = signal<string[]>([]);
  readonly searchResultsOpen = signal(false);
  readonly activeCategory = signal<string | null>(null);
  // From 760px the categories are a drawer on the left of the map, closed by default; phones
  // keep the scrolling chip row. Opening it never changes the category filter.
  readonly drawerMode = signal(true);
  readonly categoriesOpen = signal(false);
  readonly hoverTip = signal<HoverTip | null>(null);
  // Coarse simulated positions of units Sellers chose to show. They say where a unit roughly
  // is, not whether it can be booked; the calendar of the listing decides that.
  readonly fleet = signal<CatalogTrackingUnit[]>([]);
  readonly fleetStale = signal(false);
  readonly visibleFleet = computed(() => {
    const category = this.activeCategory();
    const matchingIds = this.filters().query?.trim()
      ? new Set(this.listings().map((listing) => listing.asset.id))
      : null;
    return this.fleet().filter(
      (unit) =>
        (!category || (unit.asset.category?.id ?? NO_CATEGORY) === category) &&
        (!matchingIds || matchingIds.has(unit.assetId)),
    );
  });

  readonly areas = computed(() => groupByArea(this.listings()));
  readonly placedCount = computed(() =>
    this.areas().reduce((sum, group) => sum + group.listings.length, 0),
  );
  readonly unplacedCount = computed(() => this.listings().length - this.placedCount());

  // Colour follows the category, not the filter: slots are handed out once per load, largest
  // category first, and choosing a category keeps every colour where it was.
  readonly categories = computed<MapCategory[]>(() => {
    const counts = new Map<string, { name: string; count: number }>();
    for (const listing of this.areas().flatMap((group) => group.listings)) {
      const key = categoryKey(listing.asset);
      const entry = counts.get(key);
      if (entry) entry.count += 1;
      else counts.set(key, { name: categoryName(listing.asset), count: 1 });
    }
    return [...counts.entries()]
      .sort(
        ([, left], [, right]) =>
          right.count - left.count || left.name.localeCompare(right.name, 'id'),
      )
      .map(([key, entry], index) => ({ key, ...entry, slot: Math.min(index, OTHER_SLOT) }));
  });
  readonly categoryColors = computed(() => {
    const mode = this.theme.resolved() === 'dark' ? 'dark' : 'light';
    return new Map(
      this.categories().map((item) => [
        item.key,
        item.slot < OTHER_SLOT ? CATEGORY_COLORS[mode][item.slot] : OTHER_COLOR[mode],
      ]),
    );
  });

  // Areas and counts of the chosen category; every marker and the area list follow it.
  readonly visibleAreas = computed(() => {
    const category = this.activeCategory();
    if (!category) return this.areas();
    return groupByArea(
      this.listings().filter((listing) => categoryKey(listing.asset) === category),
    );
  });
  readonly visibleCount = computed(() =>
    this.visibleAreas().reduce((sum, group) => sum + group.listings.length, 0),
  );

  readonly selectedAreas = computed(() => {
    const codes = this.selectedCodes();
    return this.visibleAreas().filter((group) => codes.includes(group.area.code));
  });
  readonly selectedListings = computed(() =>
    this.selectedAreas().flatMap((group) => group.listings),
  );
  readonly selectedTitle = computed(() => {
    const names = this.selectedAreas().map((group) => group.area.name);
    return names.length > 2
      ? `${names.slice(0, 2).join(', ')} dan ${names.length - 2} area lain`
      : names.join(' dan ');
  });

  readonly panelOpen = computed(
    () => this.selectedListings().length > 0 || this.searchResultsOpen(),
  );
  readonly panelListings = computed(() => {
    if (this.selectedCodes().length > 0) return this.selectedListings();
    if (!this.searchResultsOpen()) return [];
    const category = this.activeCategory();
    return category
      ? this.listings().filter((listing) => categoryKey(listing.asset) === category)
      : this.listings();
  });
  readonly panelTitle = computed(() =>
    this.selectedCodes().length > 0
      ? this.selectedTitle()
      : `Hasil pencarian "${this.filters().query?.trim() || ''}"`,
  );

  private map: OlMap | null = null;
  readonly maps = inject(MapServices);
  private cleanupProvider = () => {};
  // OpenStreetMap's tile policy requires a Referer; the production nginx sends none by default,
  // so each tile request opts back in to the origin-only referrer.
  private readonly basemap = this.maps.basemap();
  // One feature per area and category; a marker adds up the features it covers.
  private readonly categorySource = new VectorSource<Feature<Point>>();
  // Areas close together on screen share one marker until zoomed in; nearby markers may overlap
  // a little, the later one drawn on top.
  private readonly clusterSource = new Cluster<Feature<Point>>({
    distance: 40,
    source: this.categorySource,
  });
  private readonly markerLayer = new VectorLayer({
    source: this.clusterSource,
    style: (cluster) => this.markerStyle(cluster.get('features') as Feature<Point>[]),
  });
  private readonly fleetSource = new VectorSource<Feature<Point>>();
  private readonly fleetLayer = new VectorLayer({
    source: this.fleetSource,
    style: (feature) => this.fleetStyle(feature as Feature<Point>),
    zIndex: 5,
  });
  // The Seller's pin of a fixed listing, as the API gives it to the public: snapped to a
  // 0.02-degree grid. Shown only once zoomed into an area, and never animated. A moving asset's
  // base pin is not where it is now, so moving listings appear only as simulated fleet units.
  private readonly pinSource = new VectorSource<Feature<Point>>();
  private readonly pinLayer = new VectorLayer({
    source: this.pinSource,
    style: (feature) => this.pinStyle(feature as Feature<Point>),
    minZoom: AREA_ZOOM - 1,
    zIndex: 4,
  });
  private ring = { fill: '#ffffff', text: '#142421', font: 'sans-serif' };
  // Marker images by their look; a map shows few distinct ones.
  private readonly icons = new Map<string, Icon>();
  private readonly pinIcons = new Map<string, Icon>();
  private readonly fleetIcons = new Map<string, Icon>();
  private keepIndonesiaFramed = true;
  private loadSequence = 0;
  private loadSubscription: Subscription | null = null;
  private hasLoadedOnce = false;
  private lastServerKey = '';
  private lastLoadWasCategoryFiltered = false;

  private frameListings(): void {
    if (!this.keepIndonesiaFramed || !this.map?.getSize()) return;
    const areas = this.visibleAreas();
    // Phones and portrait tablets are too narrow to frame the whole archipelago legibly, so they
    // open on the province with the most listings; wide screens show all of Indonesia.
    const narrow =
      !this.drawerMode() ||
      (typeof window.matchMedia === 'function' && window.matchMedia(FOCUS_PRIMARY_AREA).matches);
    if (narrow && areas.length) {
      const primary = [...areas].sort((a, b) => b.listings.length - a.listings.length)[0];
      const local = areas.filter(
        ({ area }) => area.code.slice(0, 2) === primary.area.code.slice(0, 2),
      );
      this.map
        .getView()
        .fit(boundingExtent(local.map(({ area }) => fromLonLat([area.lon, area.lat]))), {
          padding: this.framePadding(this.panelOpen()),
          maxZoom: 8,
        });
      return;
    }
    const coordinates = [
      ...this.visibleAreas().map(({ area }) => fromLonLat([area.lon, area.lat])),
      ...this.visibleAreas()
        .flatMap(({ listings }) => listings)
        .filter(({ asset }) => asset.mapPoint)
        .map(({ asset }) => fromLonLat([asset.mapPoint!.longitude, asset.mapPoint!.latitude])),
      ...this.visibleFleet().map(({ position }) =>
        fromLonLat([position.longitude, position.latitude]),
      ),
    ];
    this.map.getView().fit(coordinates.length ? boundingExtent(coordinates) : INDONESIA, {
      padding: this.framePadding(this.panelOpen()),
      maxZoom: 10,
    });
  }

  constructor() {
    const destroyRef = inject(DestroyRef);
    const wide = typeof window.matchMedia === 'function' ? window.matchMedia(WIDE_MAP) : null;
    if (wide) {
      this.drawerMode.set(wide.matches);
      const follow = (event: MediaQueryListEvent) => this.drawerMode.set(event.matches);
      wide.addEventListener('change', follow);
      destroyRef.onDestroy(() => wide.removeEventListener('change', follow));
    }

    afterNextRender(() => {
      const olMap = new OlMap({
        target: this.mapElement().nativeElement,
        layers: [this.basemap, this.markerLayer, this.pinLayer, this.fleetLayer],
        view: new View({ center: fromLonLat([118, -2.5]), zoom: 4.6, minZoom: 2, maxZoom: 17 }),
      });
      this.map = olMap;
      this.cleanupProvider = this.maps.attach(olMap, this.basemap);
      // The canvas settles its size after fonts load; keep Indonesia framed until the buyer
      // moves the map themselves.
      const frameIndonesia = () => {
        if (this.keepIndonesiaFramed && olMap.getSize()) {
          this.frameListings();
        }
      };
      frameIndonesia();
      olMap.on('change:size', frameIndonesia);
      // OpenLayers stops an event when a listener returns false, so these return nothing.
      olMap.on('pointerdrag', () => {
        this.keepIndonesiaFramed = false;
      });
      olMap.getViewport()?.addEventListener(
        'wheel',
        () => {
          this.keepIndonesiaFramed = false;
        },
        { passive: true },
      );
      olMap.on('singleclick', (event) => {
        this.keepIndonesiaFramed = false;
        this.hoverTip.set(null);
        const unit = this.fleetAtPixel(event.pixel) || this.pinAtPixel(event.pixel);
        if (unit) {
          void this.router.navigate(['/rentals', unit.get('assetId')]);
          return;
        }
        const hit = this.markerAtPixel(event.pixel);
        if (hit) this.openMarker(hit.get('features') as Feature<Point>[]);
        else this.closePanel();
      });
      olMap.on('pointermove', (event) => {
        const unit = event.dragging ? null : this.fleetAtPixel(event.pixel);
        const pin = event.dragging || unit ? null : this.pinAtPixel(event.pixel);
        const hit = event.dragging || unit || pin ? null : this.markerAtPixel(event.pixel);
        this.mapElement().nativeElement.style.cursor = hit || unit || pin ? 'pointer' : '';
        this.hoverTip.set(
          unit
            ? {
                x: event.pixel[0],
                y: event.pixel[1],
                title: unit.get('name') as string,
                detail: 'Posisi armada, simulasi perkiraan ±2 km',
              }
            : pin
              ? {
                  x: event.pixel[0],
                  y: event.pixel[1],
                  title: pin.get('name') as string,
                  detail: pin.get('exact')
                    ? 'Titik lokasi produk'
                    : 'Lokasi perkiraan, sekitar ±1 km dari titik asli',
                }
              : hit
                ? this.tipFor(hit.get('features') as Feature<Point>[], event.pixel)
                : null,
        );
      });
      olMap.getViewport()?.addEventListener('pointerleave', () => this.hoverTip.set(null));
      olMap.on('movestart', () => {
        this.hoverTip.set(null);
      });
      this.applyTheme();
      this.renderMarkers();
    });
    destroyRef.onDestroy(() => {
      this.loadSubscription?.unsubscribe();
      this.cleanupProvider();
      this.map?.setTarget(undefined);
    });

    const fleetPolling = pollWhileVisible(() => this.fetchFleet(), FLEET_POLL_SECONDS).subscribe(
      (result) => {
        if (!this.allowFleet()) {
          this.fleet.set([]);
          return;
        }
        // A failed refresh leaves the last positions in place and marks them as not updated.
        if (!result.ok) {
          this.fleetStale.set(true);
          return;
        }
        this.fleetStale.set(false);
        this.fleet.set(result.data);
      },
    );
    destroyRef.onDestroy(() => fleetPolling.unsubscribe());

    effect(() => {
      const units = this.visibleFleet();
      untracked(() => {
        this.renderFleet(units);
        this.frameListings();
      });
    });

    effect(() => {
      this.theme.resolved();
      // The theme service writes <html data-theme> in its own effect; read tokens after it.
      requestAnimationFrame(() => this.applyTheme());
    });

    effect(() => {
      const filters = this.filters();
      untracked(() => {
        const key = this.serverFilterKey(filters);
        const category = filters.categoryId || null;
        if (this.hasLoadedOnce && key === this.lastServerKey && !this.lastLoadWasCategoryFiltered) {
          this.activeCategory.set(category);
          return;
        }
        this.load(filters);
      });
    });

    effect(() => {
      this.visibleAreas();
      this.categoryColors();
      this.selectedCodes();
      this.panelOpen();
      untracked(() => {
        this.renderMarkers();
        this.frameListings();
      });
    });
  }

  private serverFilterKey(filters: RentalCatalogFilters): string {
    const rest = { ...filters };
    delete rest.categoryId;
    return JSON.stringify(rest);
  }

  load(filters = this.filters()): void {
    const sequence = ++this.loadSequence;
    this.hasLoadedOnce = true;
    this.lastServerKey = this.serverFilterKey(filters);
    this.lastLoadWasCategoryFiltered = Boolean(filters.categoryId);
    this.loadSubscription?.unsubscribe();
    this.loading.set(true);
    this.error.set(null);
    this.closePanel();
    this.map?.getView().cancelAnimations();
    this.keepIndonesiaFramed = true;
    this.activeCategory.set(filters.categoryId || null);
    this.loadSubscription = this.fetchAll(filters).subscribe({
      next: ({ items, total }) => {
        if (sequence !== this.loadSequence) return;
        this.listings.set(items.filter((item) => item.slots.length > 0).map(toMapListing));
        this.total.set(total);
        this.searchResultsOpen.set(Boolean(filters.query?.trim()));
        this.loading.set(false);
      },
      error: (error) => {
        if (sequence !== this.loadSequence) return;
        this.listings.set([]);
        this.total.set(0);
        this.loading.set(false);
        this.error.set(error?.error?.message || 'Peta produk belum dapat dimuat.');
      },
    });
  }

  colorOf(key: string): string {
    return this.categoryColors().get(key) ?? OTHER_COLOR.light;
  }

  // Choosing the active category again shows every category.
  chooseCategory(key: string | null): void {
    const next = key === this.activeCategory() ? null : key;
    this.activeCategory.set(next);
    this.categoryChange.emit(next);
    const areas = this.visibleAreas();
    const codes = new Set(areas.map((group) => group.area.code));
    this.selectedCodes.update((current) => current.filter((code) => codes.has(code)));
    // Bring every area of the category into view.
    if (areas.length > 0) {
      this.reveal(
        areas.map((group) => fromLonLat([group.area.lon, group.area.lat])),
        AREA_ZOOM - 2,
      );
    }
  }

  selectArea(code: string): void {
    if (!code) {
      this.selectedCodes.set([]);
      this.searchResultsOpen.set(Boolean(this.filters().query?.trim()));
      this.hoverTip.set(null);
      this.map?.getView().cancelAnimations();
      this.keepIndonesiaFramed = true;
      this.frameListings();
      return;
    }
    const group = this.visibleAreas().find((item) => item.area.code === code);
    if (!group) {
      this.selectedCodes.set([]);
      return;
    }
    this.selectedCodes.set([code]);
    this.reveal([fromLonLat([group.area.lon, group.area.lat])], AREA_ZOOM);
  }

  closePanel(): void {
    this.selectedCodes.set([]);
    this.searchResultsOpen.set(false);
  }

  toggleCategories(): void {
    this.categoriesOpen.update((open) => !open);
  }

  // Escape inside the drawer closes it and returns focus to its handle.
  closeCategories(handle: HTMLElement): void {
    if (!this.categoriesOpen()) return;
    this.categoriesOpen.set(false);
    handle.focus();
  }

  // An area or cluster marker also opens the category drawer, without filtering. Fleet units
  // and fixed pins open their listing page instead.
  private openMarker(features: Feature<Point>[]): void {
    if (this.drawerMode()) this.categoriesOpen.set(true);
    const codes = [...new Set(features.map((feature) => feature.get('code') as string))];
    const coordinates = features.map((feature) => feature.getGeometry()!.getCoordinates());
    // A marker that spans several areas zooms in first, until they separate or the map can go
    // no further; then it lists every listing under it.
    if (codes.length > 1 && (this.map?.getView().getZoom() ?? 0) < AREA_ZOOM) {
      this.reveal(coordinates, AREA_ZOOM);
      return;
    }
    this.selectedCodes.set(codes);
    this.reveal(coordinates, Math.max(this.map?.getView().getZoom() ?? 0, AREA_ZOOM));
  }

  private tipFor(features: Feature<Point>[], pixel: number[]): HoverTip {
    const codes = new Set(features.map((feature) => feature.get('code') as string));
    const names = this.areas()
      .filter((group) => codes.has(group.area.code))
      .map((group) => group.area.name);
    const total = features.reduce((sum, feature) => sum + (feature.get('count') as number), 0);
    const categories = new Set(features.map((feature) => feature.get('key'))).size;
    return {
      x: pixel[0],
      y: pixel[1],
      title: names.length > 1 ? `${names.length} kabupaten/kota` : names[0] || '',
      detail: `${total} produk · ${categories} kategori`,
    };
  }

  // Keeps the chosen area in the part of the map the listing panel does not cover.
  private reveal(coordinates: number[][], zoom: number): void {
    const view = this.map?.getView();
    if (!view || !this.map?.getSize()) return;
    this.keepIndonesiaFramed = false;
    view.fit(boundingExtent(coordinates), {
      padding: this.framePadding(true),
      maxZoom: zoom,
      duration: 350,
    });
  }

  // Leaves room for the category list and, when open, the listing panel: on the right of wider
  // screens, as a sheet over the lower part of the map on phones.
  private framePadding(panel = false): number[] {
    const size = this.map?.getSize() ?? [0, 0];
    const style = getComputedStyle(this.mapElement().nativeElement);
    const header = parseFloat(style.getPropertyValue('--map-header-inset')) || 0;
    const tabs = parseFloat(style.getPropertyValue('--map-bottom-inset')) || 0;
    const compact = !this.drawerMode();
    if (compact && panel && size[0] > size[1] && size[1] <= 500) {
      const top = Math.min(header + 56, Math.max(0, size[1] - tabs - 104));
      const bottom = Math.min(tabs + 56, Math.max(0, size[1] - top - 48));
      return [top, size[0] / 2 + 16, bottom, 16];
    }
    const top = Math.min((compact ? 120 : 96) + header, Math.max(0, size[1] - 96));
    const baseBottom = compact ? (panel ? size[1] * 0.42 + 24 : 120) : 96;
    const bottom = Math.min(baseBottom + tabs, Math.max(0, size[1] - top - 96));
    if (!this.drawerMode()) {
      return [top, 32, bottom, 32];
    }
    const left = this.categoriesOpen() ? Math.min(300, size[0] / 4) : 64;
    const right = panel ? Math.min(400, size[0] / 2) + 64 : 64;
    return [top, right, bottom, left];
  }

  private fetchFleet(): Observable<CatalogTrackingUnit[]> {
    if (!this.allowFleet()) return of([]);
    const page = (number: number) =>
      this.trackingApi.catalog({ page: number, limit: FLEET_PAGE_LIMIT });
    return page(1).pipe(
      concatMap((first) => {
        const pages = Math.min(first.meta.totalPages, FLEET_MAX_PAGES);
        const rest = Array.from({ length: Math.max(0, pages - 1) }, (_, index) => page(index + 2));
        return (rest.length ? forkJoin(rest) : of([])).pipe(
          map((others) => [first, ...others].flatMap((result) => result.items)),
        );
      }),
    );
  }

  private renderFleet(units: CatalogTrackingUnit[]): void {
    this.fleetSource.clear();
    this.fleetSource.addFeatures(
      units.map((unit) => {
        const feature = new Feature({
          geometry: new Point(fromLonLat([unit.position.longitude, unit.position.latitude])),
        });
        const vehicleKind = resolveTrackingVehicleKind({
          categorySlug: unit.asset.category?.slug,
          categoryName: unit.asset.category?.name,
          assetName: unit.asset.name,
        });
        feature.setProperties({ assetId: unit.assetId, name: unit.asset.name, vehicleKind });
        return feature;
      }),
    );
  }

  private fleetAtPixel(pixel: number[]): Feature<Point> | null {
    const hit = this.map?.forEachFeatureAtPixel(pixel, (feature) => feature as Feature<Point>, {
      layerFilter: (layer) => layer === this.fleetLayer,
      hitTolerance: 4,
    });
    return hit ?? null;
  }

  private pinAtPixel(pixel: number[]): Feature<Point> | null {
    const hit = this.map?.forEachFeatureAtPixel(pixel, (feature) => feature as Feature<Point>, {
      layerFilter: (layer) => layer === this.pinLayer,
      hitTolerance: 4,
    });
    return hit ?? null;
  }

  // Rounded badge with a category-matched icon for static product pins.
  private pinStyle(feature: Feature<Point>): Style {
    const kind = (feature.get('pinKind') as ProductPinKind | undefined) ?? 'default';
    const key = `${kind}|${this.ring.fill}|${this.ring.text}`;
    let icon = this.pinIcons.get(key);
    if (!icon) {
      icon = drawProductPinIcon({
        kind,
        fill: this.ring.fill,
        stroke: this.ring.text,
        iconColor: this.ring.text,
        size: 28,
      });
      this.pinIcons.set(key, icon);
    }
    return new Style({ image: icon });
  }

  private renderPins(): void {
    this.pinSource.clear();
    this.pinSource.addFeatures(
      this.visibleAreas()
        .flatMap((group) => group.listings)
        .filter(({ asset }) => asset.locationMode !== 'MOVING' && asset.mapPoint)
        .map(({ asset }) => {
          const feature = new Feature({
            geometry: new Point(fromLonLat([asset.mapPoint!.longitude, asset.mapPoint!.latitude])),
          });
          const pinKind = resolveProductPinKind({
            categorySlug: asset.category?.slug,
            categoryName: asset.category?.name,
            assetName: asset.name,
          });
          feature.setProperties({
            assetId: asset.id,
            name: asset.name,
            exact: asset.mapPointPrecision === 'EXACT',
            pinKind,
          });
          return feature;
        }),
    );
  }

  // Distinct vehicle icons for simulated ships and trucks, with a clean fallback badge.
  private fleetStyle(feature: Feature<Point>): Style {
    const kind = (feature.get('vehicleKind') as TrackingVehicleKind | undefined) ?? 'default';
    const fill = kind === 'ship' ? '#0b6b8a' : this.ring.text;
    const iconColor = kind === 'ship' ? '#ffffff' : this.ring.fill;
    const key = `${kind}|${fill}|${this.ring.fill}|${iconColor}`;
    let icon = this.fleetIcons.get(key);
    if (!icon) {
      icon = drawTrackingVehicleIcon({
        kind,
        fill,
        stroke: this.ring.fill,
        iconColor,
        size: kind === 'default' ? 20 : 30,
      });
      this.fleetIcons.set(key, icon);
    }
    return new Style({ image: icon });
  }

  private fetchAll(
    filters: RentalCatalogFilters,
  ): Observable<{ items: RentalCatalogListing[]; total: number }> {
    const page = (number: number) =>
      this.rentalApi.listCatalog(
        { ...filters, page: number, limit: PAGE_LIMIT, sort: 'SOONEST' },
        this.publicCatalog(),
      );
    return page(1).pipe(
      concatMap((first) => {
        const pages = Math.min(first.meta.totalPages, MAX_PAGES);
        const rest = Array.from({ length: Math.max(0, pages - 1) }, (_, index) => index + 2);
        return from(rest).pipe(
          mergeMap((number) => page(number), PAGE_CONCURRENCY),
          toArray(),
          map((others: RentalCatalogPage[]) => ({
            items: [first, ...others].flatMap((result) => result.items),
            total: first.meta.total,
          })),
        );
      }),
    );
  }

  private renderMarkers(): void {
    this.renderPins();
    const slots = new Map(this.categories().map((item) => [item.key, item]));
    this.categorySource.clear();
    this.categorySource.addFeatures(
      this.visibleAreas().flatMap((group) => {
        const counts = new Map<string, number>();
        for (const listing of group.listings) {
          const key = categoryKey(listing.asset);
          counts.set(key, (counts.get(key) ?? 0) + 1);
        }
        return [...counts.entries()].map(([key, count]) => {
          const feature = new Feature({
            geometry: new Point(fromLonLat([group.area.lon, group.area.lat])),
          });
          feature.setProperties({
            code: group.area.code,
            key,
            name: slots.get(key)?.name ?? 'Tanpa kategori',
            slot: slots.get(key)?.slot ?? OTHER_SLOT,
            count,
          });
          return feature;
        });
      }),
    );
  }

  // The categories under one marker, largest first.
  private slicesOf(features: Feature<Point>[]): MarkerSlice[] {
    const slices = new Map<string, MarkerSlice>();
    for (const feature of features) {
      const key = feature.get('key') as string;
      const slice = slices.get(key);
      if (slice) slice.count += feature.get('count') as number;
      else
        slices.set(key, {
          key,
          count: feature.get('count') as number,
          slot: feature.get('slot') as number,
        });
    }
    return [...slices.values()].sort(
      (left, right) => right.count - left.count || left.slot - right.slot,
    );
  }

  private markerAtPixel(pixel: number[]): Feature<Point> | null {
    const hit = this.map?.forEachFeatureAtPixel(pixel, (feature) => feature as Feature<Point>, {
      layerFilter: (layer) => layer === this.markerLayer,
      hitTolerance: 2,
    });
    return hit ?? null;
  }

  private applyTheme(): void {
    const styles = getComputedStyle(this.host.nativeElement);
    const token = (name: string, fallback: string) =>
      styles.getPropertyValue(name).trim() || fallback;
    this.ring = {
      fill: token('--color-surface', this.ring.fill),
      text: token('--color-text', this.ring.text),
      font: styles.fontFamily || this.ring.font,
    };
    this.icons.clear();
    this.pinIcons.clear();
    this.fleetIcons.clear();
    this.markerLayer.changed();
    this.pinLayer.changed();
    this.fleetLayer.changed();
  }

  // A round badge with the listing count, ringed by one arc per category sized by its share.
  private markerStyle(features: Feature<Point>[]): Style {
    const colors = this.categoryColors();
    const selectedCodes = this.selectedCodes();
    const slices = this.slicesOf(features);
    const total = slices.reduce((sum, slice) => sum + slice.count, 0);
    const selected = features.some((feature) => selectedCodes.includes(feature.get('code')));
    const sliceColors = slices.map((slice) => colors.get(slice.key) ?? OTHER_COLOR.light);
    const key = [total, selected, ...slices.map((slice, i) => `${sliceColors[i]}:${slice.count}`)];
    let icon = this.icons.get(key.join('|'));
    if (!icon) {
      icon = this.drawMarker(
        total,
        slices.map((slice) => slice.count),
        sliceColors,
        selected,
      );
      this.icons.set(key.join('|'), icon);
    }
    return new Style({ image: icon, zIndex: selected ? 2 : 1 });
  }

  private drawMarker(total: number, counts: number[], colors: string[], selected: boolean): Icon {
    const ratio = window.devicePixelRatio || 1;
    const radius = markerRadius(total);
    const size = Math.ceil((radius + 6) * 2);
    const centre = size / 2;
    const canvas = document.createElement('canvas');
    canvas.width = size * ratio;
    canvas.height = size * ratio;
    const context = canvas.getContext('2d');
    if (context) {
      context.scale(ratio, ratio);
      context.shadowColor = 'rgb(0 0 0 / 25%)';
      context.shadowBlur = 4;
      context.shadowOffsetY = 1;
      context.beginPath();
      context.arc(centre, centre, radius, 0, 2 * Math.PI);
      context.fillStyle = this.ring.fill;
      context.fill();
      context.shadowColor = 'transparent';
      context.lineWidth = RING_WIDTH;
      ringArcs(counts).forEach(([start, end], index) => {
        context.beginPath();
        context.arc(centre, centre, radius - RING_WIDTH / 2, start, end);
        context.strokeStyle = colors[index];
        context.stroke();
      });
      if (selected) {
        context.beginPath();
        context.arc(centre, centre, radius + 2, 0, 2 * Math.PI);
        context.lineWidth = 3;
        context.strokeStyle = this.ring.text;
        context.stroke();
      }
      context.fillStyle = this.ring.text;
      context.font = `700 ${total >= 100 ? 12 : 13}px ${this.ring.font}`;
      context.textAlign = 'center';
      context.textBaseline = 'middle';
      context.fillText(String(total), centre, centre + 0.5);
    }
    return new Icon({ img: canvas, width: size, height: size });
  }
}

function groupByArea(listings: MapListing[]): AreaGroup[] {
  const groups = new Map<string, AreaGroup>();
  for (const listing of listings) {
    const area = listingArea(listing.asset);
    if (!area) continue;
    const group = groups.get(area.code);
    if (group) group.listings.push(listing);
    else groups.set(area.code, { area, listings: [listing] });
  }
  return [...groups.values()].sort(
    (left, right) =>
      right.listings.length - left.listings.length ||
      left.area.name.localeCompare(right.area.name, 'id'),
  );
}

function categoryKey(asset: Asset): string {
  return asset.categoryId || asset.category?.id || NO_CATEGORY;
}

function categoryName(asset: Asset): string {
  return asset.category?.name || 'Tanpa kategori';
}

function toMapListing(listing: RentalCatalogListing): MapListing {
  const cheapest = listing.slots.reduce((best, slot) =>
    (slot.priceAmount || 0) < (best.priceAmount || 0) ? slot : best,
  );
  const earliest = listing.slots.reduce((best, slot) =>
    new Date(slot.startAt).getTime() < new Date(best.startAt).getTime() ? slot : best,
  );
  return {
    asset: listing.asset,
    price: cheapest.priceAmount || 0,
    currency: earliest.currency,
    availableFrom: earliest.startAt,
    slots: listing.slots,
  };
}
