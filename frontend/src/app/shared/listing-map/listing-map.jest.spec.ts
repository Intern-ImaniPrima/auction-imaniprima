import { afterEach, beforeAll, describe, expect, it, jest } from '@jest/globals';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { CatalogTrackingUnit, TrackingApiService } from '../../core/tracking-api.service';

import { Asset, Availability } from '../../core/models';
import {
  RentalApiService,
  RentalCatalogFilters,
  RentalCatalogPage,
} from '../../core/rental-api.service';
import Feature from 'ol/Feature';
import Point from 'ol/geom/Point';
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
    name: `Listing ${id}`,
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

  it('grows the badge with the listing count up to a limit', () => {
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

  function setup(fleet: CatalogTrackingUnit[] = []) {
    const listCatalog = jest.fn((filters: RentalCatalogFilters) =>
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
    fixture.componentRef.setInput('filters', { categoryId: 'venue' });
    fixture.detectChanges();
    return { fixture, listCatalog };
  }

  it('pages through the whole catalog with the page filters', () => {
    const { listCatalog } = setup();

    expect(listCatalog).toHaveBeenCalledTimes(2);
    expect(listCatalog).toHaveBeenCalledWith(
      expect.objectContaining({ categoryId: 'venue', page: 2, limit: 24 }),
    );
  });

  it('groups listings by area and keeps unplaced listings out of the map', () => {
    const { fixture } = setup();
    const map = fixture.componentInstance;

    expect(map.areas().map((group) => [group.area.name, group.listings.length])).toEqual([
      ['Jakarta Selatan', 2],
    ]);
    expect(map.unplacedCount()).toBe(1);
    expect(fixture.nativeElement.textContent).toContain(
      '1 listing belum mencantumkan wilayah dan hanya tampil di daftar.',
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
      assetId: `asset-${id}`,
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
    expect(legend()).toContain('Ketersediaan tetap mengikuti kalender listing');

    map.chooseCategory('venue');
    fixture.detectChanges();
    expect(map.visibleFleet().map((item) => item.id)).toEqual(['1']);
    expect(legend()).toContain('1 posisi armada');
  });
});
