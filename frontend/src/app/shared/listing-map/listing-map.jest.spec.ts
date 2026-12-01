import { afterEach, beforeAll, describe, expect, it, jest } from '@jest/globals';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { of, Subject } from 'rxjs';
import { CatalogTrackingUnit, TrackingApiService } from '../../core/tracking-api.service';

import { Asset, Availability } from '../../core/models';
import {
  RentalApiService,
  RentalCatalogFilters,
  RentalCatalogPage,
} from '../../core/rental-api.service';
import Feature from 'ol/Feature';
import Point from 'ol/geom/Point';
import OlMap from 'ol/Map';
import { Icon } from 'ol/style';
import { ListingMap, markerRadius, ringArcs } from './listing-map';

function asset(
  id: string,
  baseLocation: string,
  regencyCode?: string,
  category?: { id: string; name: string },
): Asset {
  return {
    id,
    categoryId: category?.id,
    category,
    ownerId: 'seller-map',
    name: `Produk ${id}`,
    assetType: 'OTHER',
    status: 'ACTIVE',
    baseLocation,
    createdAt: '2026-10-01T00:00:00.000Z',
    metadata: regencyCode
      ? { address: { provinceCode: regencyCode.slice(0, 2), regencyCode } }
      : null,
  } as Asset;
}

function slot(assetId: string, priceAmount: number, startAt: string): Availability {
  return {
    id: `${assetId}-${priceAmount}`,
    assetId,
    startAt,
    endAt: '2026-12-31T00:00:00.000Z',
    priceAmount,
    currency: 'IDR',
    status: 'AVAILABLE',
  } as Availability;
}

function page(items: RentalCatalogPage['items'], number: number, total: number): RentalCatalogPage {
  return {
    items,
    meta: { page: number, limit: 24, total, totalPages: 2 },
    facets: {
      availableSlotCount: 0,
      verifiedListingCount: 0,
      locationCount: 0,
      categoryCounts: {},
    },
  };
}

// OpenLayers watches its container size; JSDOM has no ResizeObserver.
class ResizeObserverStub {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}

const VENUE = { id: 'venue', name: 'Venue' };
const GEAR = { id: 'gear', name: 'Peralatan' };

describe('marker ring', () => {
  it('gives each category an arc sized by its share of the marker', () => {
    const arcs = ringArcs([6, 3, 3]);

    expect(arcs[0][0]).toBeCloseTo(-Math.PI / 2);
    expect(arcs[0][1] - arcs[0][0]).toBeCloseTo(Math.PI);
    expect(arcs[1][1] - arcs[1][0]).toBeCloseTo(Math.PI / 2);
    expect(arcs[2][1]).toBeCloseTo((3 * Math.PI) / 2);
  });

  it('grows the badge with the produk count up to a limit', () => {
    expect(markerRadius(1)).toBe(16);
    expect(markerRadius(8)).toBeGreaterThan(markerRadius(2));
    expect(markerRadius(10000)).toBe(30);
  });
});

describe('ListingMap', () => {
  beforeAll(() => {
    Object.assign(globalThis, { ResizeObserver: globalThis.ResizeObserver ?? ResizeObserverStub });
  });

  afterEach(() => {
    TestBed.resetTestingModule();
  });

  function setup(fleet: CatalogTrackingUnit[] = [], filters: RentalCatalogFilters = {}) {
    const listCatalog = jest.fn<RentalApiService['listCatalog']>(
      (filters: RentalCatalogFilters = {}) =>
        of(
          filters.page === 1
            ? page(
                [
                  {
                    asset: asset('a', 'Senayan, Jakarta Selatan', '31.74', VENUE),
                    slots: [
                      slot('a', 300000, '2026-11-05T00:00:00.000Z'),
                      slot('a', 250000, '2026-11-09T00:00:00.000Z'),
                    ],
                  },
                  {
                    asset: asset('b', 'Cilandak, Jakarta Selatan', undefined, GEAR),
                    slots: [slot('b', 100000, '2026-11-02T00:00:00.000Z')],
                  },
                ],
                1,
                3,
              )
            : page(
                [
                  {
                    asset: asset('c', 'Gudang pusat'),
                    slots: [slot('c', 90000, '2026-11-02T00:00:00.000Z')],
                  },
                ],
                2,
                3,
              ),
        ),
    );
    TestBed.configureTestingModule({
      imports: [ListingMap],
      providers: [
        provideRouter([]),
        {
          provide: TrackingApiService,
          useValue: {
            catalog: () =>
              of({
                items: fleet,
                meta: { page: 1, limit: 50, total: fleet.length, totalPages: 1 },
                pollAfterSeconds: 5,
                source: 'SIMULATED',
                isLiveGps: false,
              }),
          },
        },
        { provide: RentalApiService, useValue: { listCatalog } },
      ],
    });
    const fixture = TestBed.createComponent(ListingMap);
    fixture.componentRef.setInput('filters', filters);
    fixture.detectChanges();
    return { fixture, listCatalog };
  }

  for (const height of [400, 851]) {
    it(`keeps a visible map region under header and sheet overlays at height ${height}`, () => {
      const { fixture } = setup();
      const component = fixture.componentInstance;
      const canvas = fixture.nativeElement.querySelector('.map-canvas') as HTMLElement;
      canvas.style.setProperty('--map-header-inset', '128px');
      canvas.style.setProperty('--map-bottom-inset', '88px');
      const map = new OlMap();
      map.setSize([393, height]);
      component['map'] = map;
      component.drawerMode.set(false);
      const [top, , bottom] = component['framePadding'](true);
      expect(top).toBeGreaterThanOrEqual(128);
      expect(bottom).toBeGreaterThanOrEqual(0);
      expect(height - top - bottom).toBeGreaterThanOrEqual(96);
      map.dispose();
    });
  }

  it('pages through the whole catalog with the page filters', () => {
    const { fixture, listCatalog } = setup([], { categoryId: 'venue' });

    expect(fixture.componentInstance.activeCategory()).toBe('venue');
    expect(listCatalog).toHaveBeenCalledTimes(2);
    expect(listCatalog).toHaveBeenCalledWith(
      expect.objectContaining({ categoryId: 'venue', page: 2, limit: 24 }),
      false,
    );
  });

  it('frames short landscape results beside the map and clear of the bottom navigation', () => {
    const { fixture } = setup();
    const component = fixture.componentInstance;
    const canvas = fixture.nativeElement.querySelector('.map-canvas') as HTMLElement;
    canvas.style.setProperty('--map-header-inset', '128px');
    canvas.style.setProperty('--map-bottom-inset', '88px');
    const map = new OlMap();
    map.setSize([667, 375]);
    component['map'] = map;
    component.drawerMode.set(false);
    const [top, right, bottom, left] = component['framePadding'](true);
    expect(top).toBeGreaterThanOrEqual(128);
    expect(right).toBeGreaterThanOrEqual(667 / 2);
    expect(bottom).toBeGreaterThanOrEqual(88);
    expect(375 - top - bottom).toBeGreaterThanOrEqual(48);
    expect(667 - left - right).toBeGreaterThan(0);
    map.dispose();
  });

  it('updates the selected category when route filters change', () => {
    const { fixture } = setup([], { categoryId: 'venue' });
    fixture.componentRef.setInput('filters', { categoryId: 'gear' });
    fixture.detectChanges();
    expect(fixture.componentInstance.activeCategory()).toBe('gear');
    fixture.componentRef.setInput('filters', {});
    fixture.detectChanges();
    expect(fixture.componentInstance.activeCategory()).toBeNull();
  });

  it('groups listings by area and keeps unplaced listings out of the map', () => {
    const { fixture } = setup();
    const map = fixture.componentInstance;

    expect(map.areas().map((group) => [group.area.name, group.listings.length])).toEqual([
      ['Jakarta Selatan', 2],
    ]);
    expect(map.unplacedCount()).toBe(1);
    expect(fixture.nativeElement.textContent).toContain(
      '1 produk belum mencantumkan wilayah dan hanya tampil di daftar.',
    );
  });

  it('shows the cheapest rate and earliest window of the chosen area', () => {
    const { fixture } = setup();

    fixture.componentInstance.selectArea('31.74');
    fixture.detectChanges();

    const cards = fixture.nativeElement.querySelectorAll('.map-panel app-rental-listing-card');
    expect(cards.length).toBe(2);
    expect(fixture.componentInstance.selectedListings()[0]).toEqual(
      expect.objectContaining({ price: 250000, availableFrom: '2026-11-05T00:00:00.000Z' }),
    );
    expect(cards[0].querySelector('a').getAttribute('href')).toBe('/rentals/a');

    fixture.componentInstance.closePanel();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.map-panel')).toBeNull();
  });

  it('opens search results across areas, including listings without map coordinates', () => {
    const { fixture } = setup([], { query: 'produk' });
    const component = fixture.componentInstance;
    expect(component.panelOpen()).toBe(true);
    expect(component.panelListings().map((listing) => listing.asset.id)).toEqual(['a', 'b', 'c']);
    expect(component.panelTitle()).toBe('Hasil pencarian "produk"');
    expect(
      fixture.nativeElement.querySelectorAll('.map-panel app-rental-listing-card'),
    ).toHaveLength(3);

    component.selectArea('31.74');
    fixture.detectChanges();
    expect(component.panelListings().map((listing) => listing.asset.id)).toEqual(['a', 'b']);
    component.selectArea('');
    fixture.detectChanges();
    expect(component.panelListings().map((listing) => listing.asset.id)).toEqual(['a', 'b', 'c']);
    component.closePanel();
    fixture.detectChanges();
    expect(component.panelOpen()).toBe(false);
    expect(component.filters().query).toBe('produk');
  });

  it('resets the overview and cancels an unfinished city zoom when all areas is selected', () => {
    const { fixture } = setup();
    const component = fixture.componentInstance;
    const map = new OlMap();
    map.setSize([1440, 900]);
    component['map'] = map;
    const view = map.getView();
    const fitView = jest.spyOn(view, 'fit').mockImplementation(() => {});
    const cancel = jest.spyOn(view, 'cancelAnimations');
    component['frameListings']();
    const initial = fitView.mock.calls[0];
    component.selectArea('31.74');
    expect(component['keepIndonesiaFramed']).toBe(false);
    component.selectArea('');
    expect(cancel).toHaveBeenCalled();
    expect(component['keepIndonesiaFramed']).toBe(true);
    expect(fitView.mock.calls.at(-1)).toEqual(initial);
    expect(component.selectedCodes()).toEqual([]);
    map.dispose();
  });

  it('keeps category filtering in global search results and clears results for an empty query', () => {
    const { fixture } = setup([], { query: 'produk', categoryId: 'gear' });
    const component = fixture.componentInstance;
    expect(component.panelListings().map((listing) => listing.asset.id)).toEqual(['b']);
    fixture.componentRef.setInput('filters', {});
    fixture.detectChanges();
    expect(component.panelOpen()).toBe(false);
    expect(component.panelListings()).toEqual([]);
  });

  it('shows an empty search state without leaving the previous area panel behind', () => {
    const { fixture, listCatalog } = setup();
    fixture.componentInstance.selectArea('31.74');
    listCatalog.mockReturnValue(
      of({ ...page([], 1, 0), meta: { page: 1, limit: 24, total: 0, totalPages: 0 } }),
    );
    fixture.componentRef.setInput('filters', { query: 'tidak ditemukan' });
    fixture.detectChanges();
    expect(fixture.componentInstance.selectedCodes()).toEqual([]);
    expect(fixture.componentInstance.panelOpen()).toBe(true);
    expect(fixture.nativeElement.querySelector('.map-panel-empty')?.textContent).toContain(
      'Belum ada produk yang cocok',
    );
    expect(fixture.nativeElement.querySelectorAll('.map-state')).toHaveLength(0);
  });

  for (const query of ['produk', undefined]) {
    it(`offers explicit empty-category recovery with query ${query ?? '(none)'}`, () => {
      const { fixture, listCatalog } = setup([], { query, categoryId: 'venue' });
      const component = fixture.componentInstance;
      listCatalog.mockReturnValue(
        of({ ...page([], 1, 0), meta: { page: 1, limit: 24, total: 0, totalPages: 0 } }),
      );
      component.load();
      fixture.detectChanges();
      const changed = jest.fn();
      component.categoryChange.subscribe(changed);
      expect(component.activeCategory()).toBe('venue');
      expect(changed).not.toHaveBeenCalled();
      expect(fixture.nativeElement.querySelector('.category-drawer')).not.toBeNull();
      const reset = fixture.nativeElement.querySelector(
        query ? '.map-panel-reset' : '.map-state button',
      ) as HTMLButtonElement;
      expect(reset.textContent).toContain('Hapus filter kategori');
      reset.click();
      expect(changed).toHaveBeenCalledWith(null);
      expect(component.filters()).toEqual({ query, categoryId: 'venue' });

      const recovered = {
        asset: asset('gear-result', 'Jakarta Selatan', '31.74', GEAR),
        slots: [slot('gear-result', 100000, '2099-01-01T00:00:00.000Z')],
      };
      listCatalog.mockReturnValue(
        of({ ...page([recovered], 1, 1), meta: { page: 1, limit: 24, total: 1, totalPages: 1 } }),
      );
      fixture.componentRef.setInput('filters', { query });
      fixture.detectChanges();
      expect(listCatalog).toHaveBeenLastCalledWith(
        expect.objectContaining({ query, page: 1 }),
        false,
      );
      expect(component.activeCategory()).toBeNull();
      expect(component.listings()[0].asset.id).toBe('gear-result');
      expect(fixture.nativeElement.querySelector('.map-panel-reset')).toBeNull();
    });
  }

  it('filters markers and the area panel by the chosen category', () => {
    const { fixture } = setup();
    const map = fixture.componentInstance;

    expect(map.categories()).toEqual([
      { key: 'gear', name: 'Peralatan', count: 1, slot: 0 },
      { key: 'venue', name: 'Venue', count: 1, slot: 1 },
    ]);
    // Each category keeps its own marker colour.
    expect(map.colorOf('gear')).toBe('#2a78d6');
    expect(map.colorOf('venue')).toBe('#eb6834');
    map.selectArea('31.74');

    const buttons: HTMLButtonElement[] = Array.from(
      fixture.nativeElement.querySelectorAll('.map-categories button'),
    );
    expect(buttons.map((button) => button.textContent?.replace(/\s+/g, ' ').trim())).toEqual([
      'Semua kategori 2',
      'Peralatan 1',
      'Venue 1',
    ]);
    buttons[2].click();
    fixture.detectChanges();

    expect(buttons[2].getAttribute('aria-pressed')).toBe('true');
    expect(map.visibleCount()).toBe(1);
    expect(map.selectedListings().map((listing) => listing.asset.id)).toEqual(['a']);

    // Choosing the active category again shows every category, without repainting.
    buttons[2].click();
    fixture.detectChanges();
    expect(map.activeCategory()).toBeNull();
    expect(map.visibleCount()).toBe(2);
    expect(map.colorOf('venue')).toBe('#eb6834');
  });

  it('keeps the categories in a closed drawer until its handle is used', () => {
    const { fixture } = setup();
    const map = fixture.componentInstance;
    const element: HTMLElement = fixture.nativeElement;
    const drawer = () => element.querySelector('.category-drawer') as HTMLElement;
    const list = () => element.querySelector('#map-categories') as HTMLElement;
    const handle = element.querySelector('.drawer-handle') as HTMLButtonElement;

    expect(drawer().classList).not.toContain('open');
    expect(list().hasAttribute('inert')).toBe(true);
    expect(handle.getAttribute('aria-controls')).toBe('map-categories');
    expect(handle.getAttribute('aria-expanded')).toBe('false');
    expect(handle.textContent?.trim()).toBe('Kategori');

    handle.click();
    fixture.detectChanges();
    expect(drawer().classList).toContain('open');
    expect(list().hasAttribute('inert')).toBe(false);
    expect(handle.getAttribute('aria-expanded')).toBe('true');
    // Opening the drawer is not a filter.
    expect(map.activeCategory()).toBeNull();
    expect(map.visibleCount()).toBe(2);

    // Escape closes it and gives focus back to the handle.
    list().querySelector('button')?.focus();
    drawer().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    fixture.detectChanges();
    expect(handle.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(handle);
  });

  it('opens the category drawer from an area marker without filtering', () => {
    const { fixture } = setup();
    const map = fixture.componentInstance;
    const marker = new Feature({ geometry: new Point([0, 0]), code: '31.74' });

    (map as unknown as { openMarker(features: Feature<Point>[]): void }).openMarker([marker]);
    fixture.detectChanges();

    expect(map.categoriesOpen()).toBe(true);
    expect(map.activeCategory()).toBeNull();
    // Both listings of the area stay listed: no category was applied.
    expect(map.selectedListings().map((listing) => listing.asset.id)).toEqual(['a', 'b']);
  });

  it('shows simulated fleet positions as approximate and follows the category filter', () => {
    const unit = (id: string, category: { id: string; name: string }): CatalogTrackingUnit => ({
      id,
      assetId: id === '1' ? 'a' : id === '2' ? 'b' : `asset-${id}`,
      asset: {
        id: `asset-${id}`,
        name: `Unit ${id}`,
        category: { ...category, slug: category.id },
      },
      source: 'SIMULATED',
      isLiveGps: false,
      simulationState: 'RUNNING',
      precision: 'APPROXIMATE_SIMULATION',
      position: { longitude: 106.82, latitude: -6.2, generatedAt: '2026-10-31T00:00:00.000Z' },
      gridDegrees: 0.02,
    });
    jest.useFakeTimers();
    const { fixture } = setup([unit('1', VENUE), unit('2', GEAR)]);
    jest.advanceTimersByTime(0);
    fixture.detectChanges();
    jest.useRealTimers();
    const map = fixture.componentInstance;
    const legend = () =>
      fixture.nativeElement.querySelector('.fleet-legend')?.textContent?.replace(/\s+/g, ' ');

    expect(map.visibleFleet()).toHaveLength(2);
    expect(legend()).toContain('2 posisi armada, simulasi perkiraan');
    expect(legend()).toContain('Ketersediaan tetap mengikuti kalender produk');

    map.chooseCategory('venue');
    fixture.detectChanges();
    expect(map.visibleFleet().map((item) => item.id)).toEqual(['1']);
    expect(legend()).toContain('1 posisi armada');

    map.fleet.update((units) => [...units, unit('3', GEAR)]);
    fixture.componentRef.setInput('filters', { query: 'produk' });
    fixture.detectChanges();
    expect(map.visibleFleet().map((item) => item.id)).toEqual(['1', '2']);
    expect(legend()).toContain('2 posisi armada');
  });

  it('keeps all categories in the drawer when filtering by category after initial load and unsubscribes on reload', () => {
    const { fixture, listCatalog } = setup();
    const map = fixture.componentInstance;
    const callsAfterMount = listCatalog.mock.calls.length;

    expect(map.categories().map((item) => item.key)).toEqual(['gear', 'venue']);

    fixture.componentRef.setInput('filters', { categoryId: 'venue' });
    fixture.detectChanges();
    expect(map.activeCategory()).toBe('venue');
    expect(map.categories().map((item) => item.key)).toEqual(['gear', 'venue']);
    expect(listCatalog).toHaveBeenCalledTimes(callsAfterMount);

    const inflight = new Subject<RentalCatalogPage>();
    listCatalog.mockReturnValueOnce(inflight.asObservable());
    fixture.componentRef.setInput('filters', { query: 'pertama' });
    fixture.detectChanges();
    expect(inflight.observed).toBe(true);

    listCatalog.mockReturnValueOnce(of(page([], 1, 0)));
    fixture.componentRef.setInput('filters', { query: 'kedua' });
    fixture.detectChanges();
    expect(inflight.observed).toBe(false);
  });

  it('renders ship and truck fleet units with distinct vehicle kinds and Icon styles', () => {
    const fleet: CatalogTrackingUnit[] = [
      {
        id: 'ship-1',
        assetId: 'a',
        asset: {
          id: 'a',
          name: 'Kapal Kargo 1.000 DWT',
          category: { id: 'cat-ship', name: 'Sewa Kapal', slug: 'sewa-kapal' },
        },
        source: 'SIMULATED',
        isLiveGps: false,
        simulationState: 'RUNNING',
        precision: 'APPROXIMATE_SIMULATION',
        position: { longitude: 101.44, latitude: 1.67, generatedAt: '2026-12-01T00:00:00.000Z' },
        gridDegrees: 0.02,
      },
      {
        id: 'truck-1',
        assetId: 'b',
        asset: {
          id: 'b',
          name: 'Truk Wingbox 8 Ton',
          category: { id: 'cat-truck', name: 'Sewa Truk', slug: 'sewa-truk' },
        },
        source: 'SIMULATED',
        isLiveGps: false,
        simulationState: 'RUNNING',
        precision: 'APPROXIMATE_SIMULATION',
        position: { longitude: 112.75, latitude: -7.25, generatedAt: '2026-12-01T00:00:00.000Z' },
        gridDegrees: 0.02,
      },
    ];
    jest.useFakeTimers();
    const { fixture } = setup(fleet);
    jest.advanceTimersByTime(0);
    fixture.detectChanges();
    jest.useRealTimers();

    const map = fixture.componentInstance as unknown as {
      fleetSource: { getFeatures(): Feature<Point>[] };
      fleetStyle(feature: Feature<Point>): { getImage(): unknown };
    };
    const features = map.fleetSource.getFeatures();
    expect(features).toHaveLength(2);
    const byAsset = new Map(features.map((item) => [item.get('assetId') as string, item]));
    expect(byAsset.get('a')?.get('vehicleKind')).toBe('ship');
    expect(byAsset.get('b')?.get('vehicleKind')).toBe('truck');
    expect(map.fleetStyle(byAsset.get('a')!).getImage()).toBeInstanceOf(Icon);
    expect(map.fleetStyle(byAsset.get('b')!).getImage()).toBeInstanceOf(Icon);
  });
});
