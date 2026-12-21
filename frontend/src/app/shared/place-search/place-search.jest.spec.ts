import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { MapServices, PlaceResult } from '../../core/map-services';
import { PlaceSearch } from './place-search';

describe('PlaceSearch', () => {
  afterEach(() => {
    TestBed.resetTestingModule();
  });
  function render(enabled = false) {
    const config = {
      provider: enabled ? ('google' as const) : ('osm' as const),
      browserKey: null,
      searchEnabled: enabled,
    };
    const maps = {
      configuration: signal(config),
      load: jest.fn(async () => config),
      search: jest.fn<MapServices['search']>(),
      resolveLink: jest.fn<MapServices['resolveLink']>(),
    };
    TestBed.configureTestingModule({
      imports: [PlaceSearch],
      providers: [{ provide: MapServices, useValue: maps }],
    });
    const fixture = TestBed.createComponent(PlaceSearch);
    fixture.detectChanges();
    const selected = jest.spyOn(fixture.componentInstance.selected, 'emit');
    return { component: fixture.componentInstance, fixture, maps, selected };
  }
  it('accepts manual coordinates and Google point links without provider calls', async () => {
    const { component, maps, selected } = render();
    component.update('-6.2, 106.8');
    await component.search();
    expect(selected).toHaveBeenCalledWith(
      expect.objectContaining({ point: { latitude: -6.2, longitude: 106.8 } }),
    );
    expect(maps.search).not.toHaveBeenCalled();
    maps.resolveLink.mockResolvedValue({
      point: { latitude: -6.2, longitude: 106.8 },
      query: null,
    });
    component.update('https://maps.app.goo.gl/abc');
    await component.search();
    expect(maps.resolveLink).toHaveBeenCalledWith('https://maps.app.goo.gl/abc');
    expect(selected).toHaveBeenCalledTimes(2);
  });
  it('explains missing configuration and preserves manual fallback', async () => {
    const { component, maps } = render();
    component.update('Gudang Jakarta');
    await component.search();
    expect(component.error()).toContain('belum tersedia');
    expect(maps.search).not.toHaveBeenCalled();
  });
  it('searches a named Google link through the configured provider without silently selecting the first result', async () => {
    const { component, maps, selected } = render(true);
    maps.resolveLink.mockResolvedValue({ point: null, query: 'Monumen Nasional Jakarta' });
    maps.search.mockResolvedValue([
      {
        id: 'monas',
        label: 'Monas',
        address: 'Jakarta',
        point: { latitude: -6.17, longitude: 106.82 },
      },
    ]);
    component.update('https://maps.app.goo.gl/place');
    await component.search();
    expect(maps.search).toHaveBeenCalledWith('Monumen Nasional Jakarta');
    expect(component.results()).toHaveLength(1);
    expect(selected).not.toHaveBeenCalled();
  });
  it('ignores an old result after the user changes the query', async () => {
    const { component, maps } = render(true);
    let resolve!: (places: PlaceResult[]) => void;
    maps.search.mockImplementation(
      () =>
        new Promise((done) => {
          resolve = done;
        }),
    );
    component.update('Gudang Jakarta');
    const task = component.search();
    await Promise.resolve();
    component.update('Gudang Bandung');
    resolve([
      { id: 'a', label: 'Jakarta', address: 'Jakarta', point: { latitude: -6, longitude: 106 } },
    ]);
    await task;
    expect(component.results()).toEqual([]);
    expect(component.busy()).toBe(false);
  });
  it('searches OSM named-place links without sending them to the Google resolver', async () => {
    const { component, maps } = render(true);
    maps.search.mockResolvedValue([]);
    component.update('https://www.openstreetmap.org/search?query=Monas');
    await component.search();
    expect(maps.search).toHaveBeenCalledWith('Monas');
    expect(maps.resolveLink).not.toHaveBeenCalled();
    component.update('https://www.openstreetmap.org/#map=18/-6.17/106.82');
    await component.search();
    expect(component.error()).toContain('penanda titik');
    expect(maps.resolveLink).not.toHaveBeenCalled();
  });
  it('shows progress while searching and allows choosing an OSM result', async () => {
    const { component, maps, fixture, selected } = render(true);
    maps.configuration.set({ provider: 'osm', browserKey: null, searchEnabled: true });
    let resolve!: (places: PlaceResult[]) => void;
    maps.search.mockImplementation(
      () =>
        new Promise<PlaceResult[]>((done) => {
          resolve = done;
        }),
    );
    component.update('monas');
    const task = component.search();
    await Promise.resolve();
    fixture.detectChanges();
    const button: HTMLButtonElement = fixture.nativeElement.querySelector('.search-row button');
    expect(button.disabled).toBe(true);
    expect(button.textContent).toContain('Mencari');
    const place = {
      id: 'monas',
      label: 'Monumen Nasional',
      address: 'Jakarta',
      point: { latitude: -6.1754, longitude: 106.8272 },
    };
    resolve([place]);
    await task;
    fixture.detectChanges();
    expect(button.disabled).toBe(false);
    expect(fixture.nativeElement.textContent).toContain('OpenStreetMap');
    const result: HTMLButtonElement = fixture.nativeElement.querySelector('li button');
    result.click();
    expect(selected).toHaveBeenCalledWith(place);
    expect(component.results()).toEqual([]);
  });

  it('triggers debounced autocomplete when typing at least 3 characters and forwards regionHint', async () => {
    jest.useFakeTimers();
    try {
      const { component, maps, fixture } = render(true);
      fixture.componentRef.setInput('regionHint', 'Kota Tangerang Selatan, Banten');
      fixture.detectChanges();
      maps.search.mockResolvedValue([
        {
          id: 'kenanga',
          label: 'Jalan Kenanga',
          address: 'Tangerang Selatan',
          point: { latitude: -6.27, longitude: 106.73 },
        },
      ]);

      component.update('jl. kenanga');
      expect(maps.search).not.toHaveBeenCalled();

      jest.advanceTimersByTime(400);
      await Promise.resolve();
      await Promise.resolve();

      expect(maps.search).toHaveBeenCalledWith('jl. kenanga', {
        mode: 'autocomplete',
        regionHint: 'Kota Tangerang Selatan, Banten',
      });
      expect(component.results()).toHaveLength(1);
    } finally {
      jest.useRealTimers();
    }
  });

  it('auto-resolves pasted share text and OSM shortlinks after 300ms', async () => {
    jest.useFakeTimers();
    try {
      const { component, maps, selected } = render(true);
      maps.resolveLink.mockResolvedValue({
        point: { latitude: -3.702392, longitude: 122.574462 },
        query: null,
      });

      component.update('Lokasi saya https://osm.org/go/t25N2A--?m');
      jest.advanceTimersByTime(300);
      await Promise.resolve();
      await Promise.resolve();

      expect(maps.resolveLink).toHaveBeenCalledWith('https://osm.org/go/t25N2A--?m');
      expect(selected).toHaveBeenCalledWith(
        expect.objectContaining({
          point: { latitude: -3.702392, longitude: 122.574462 },
        }),
      );
    } finally {
      jest.useRealTimers();
    }
  });
});
