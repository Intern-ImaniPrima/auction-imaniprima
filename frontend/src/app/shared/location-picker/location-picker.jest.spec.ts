import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { ListingLocationMode, MapPoint } from '../../core/models';
import { RegionAddress } from '../../core/region-address';
import { LocationPicker, parsePoint, samePoint } from './location-picker';
import { MapServices } from '../../core/map-services';

const jakarta: RegionAddress = {
  provinceCode: '31',
  regencyCode: '31.71',
  districtCode: '31.71.01',
  villageCode: '31.71.01.1001',
  street: 'Jalan Medan Merdeka Barat 12',
};
const bandung: RegionAddress = { ...jakarta, provinceCode: '32', regencyCode: '32.73' };

async function render(point: MapPoint | null = null, mode: ListingLocationMode = 'FIXED') {
  await TestBed.configureTestingModule({
    imports: [LocationPicker],
    providers: [provideRouter([])],
  }).compileComponents();
  const fixture = TestBed.createComponent(LocationPicker);
  fixture.componentRef.setInput('mode', mode);
  fixture.componentRef.setInput('point', point);
  fixture.componentRef.setInput('address', jakarta);
  fixture.detectChanges();
  const points: (MapPoint | null)[] = [];
  const modes: ListingLocationMode[] = [];
  fixture.componentInstance.pointChange.subscribe((value) => points.push(value));
  fixture.componentInstance.modeChange.subscribe((value) => modes.push(value));
  return { fixture, component: fixture.componentInstance, points, modes };
}

describe('location point helpers', () => {
  it('reads decimal commas, rounds to six decimals and keeps 0,0 as a real point', () => {
    expect(parsePoint('-6,1753921', '106.8271534')).toEqual({
      latitude: -6.175392,
      longitude: 106.827153,
    });
    expect(parsePoint('0', '0')).toEqual({ latitude: 0, longitude: 0 });
  });

  it('refuses empty, non-numeric and out-of-range coordinates', () => {
    expect(parsePoint('', '106')).toBeNull();
    expect(parsePoint('abc', '106')).toBeNull();
    expect(parsePoint('91', '106')).toBeNull();
    expect(parsePoint('-6', '181')).toBeNull();
  });

  it('compares points at the stored precision', () => {
    expect(samePoint({ latitude: 1.0000001, longitude: 2 }, { latitude: 1, longitude: 2 })).toBe(
      true,
    );
    expect(samePoint(null, null)).toBe(true);
    expect(samePoint(null, { latitude: 1, longitude: 2 })).toBe(false);
  });
});

describe('LocationPicker', () => {
  it('ignores device coordinates arriving after the user selected another place', async () => {
    const { component } = await render();
    const previous = Object.getOwnPropertyDescriptor(navigator, 'geolocation');
    let deliver!: PositionCallback;
    Object.defineProperty(navigator, 'geolocation', {
      configurable: true,
      value: {
        getCurrentPosition: (callback: PositionCallback) => {
          deliver = callback;
        },
      },
    });
    try {
      component.locateMe();
      component.choosePlace({
        id: 'manual',
        label: 'Gudang dipilih',
        address: 'Bandung',
        point: { latitude: -6.9, longitude: 107.6 },
      });
      deliver({ coords: { latitude: -6.2, longitude: 106.8 } } as GeolocationPosition);
      expect(component.draft()).toEqual({ latitude: -6.9, longitude: 107.6 });
      expect(component.locating()).toBe(false);
    } finally {
      if (previous) Object.defineProperty(navigator, 'geolocation', previous);
      else Reflect.deleteProperty(navigator, 'geolocation');
    }
  });
  afterEach(() => {
    TestBed.resetTestingModule();
  });

  it('stores nothing until the Seller confirms a typed or clicked point', async () => {
    const { component, points, fixture } = await render();
    expect(component.status()).toContain('Belum ada titik');
    component.setLatitude('-6.175392');
    component.setLongitude('106.827153');
    component.applyCoordinates();
    fixture.detectChanges();
    expect(component.unconfirmed()).toBe(true);
    expect(points).toEqual([]);
    expect(fixture.nativeElement.textContent).toContain('belum disimpan');
    component.confirm();
    expect(points).toEqual([{ latitude: -6.175392, longitude: 106.827153 }]);
  });
  it('only autofills address after confirmation and drops a stale reverse-geocode result', async () => {
    const { component, fixture } = await render();
    const maps = TestBed.inject(MapServices);
    maps.configuration.set({ provider: 'google', browserKey: 'test', searchEnabled: true });
    let resolve!: (value: Awaited<ReturnType<MapServices['reverse']>>) => void;
    const reverse = jest.spyOn(maps, 'reverse').mockImplementation(
      () =>
        new Promise((done) => {
          resolve = done;
        }),
    );
    const emit = jest.spyOn(component.addressSuggested, 'emit');
    component.choosePlace({
      id: 'a',
      label: 'Gudang',
      address: 'Jakarta',
      point: { latitude: -6.2, longitude: 106.8 },
    });
    expect(reverse).not.toHaveBeenCalled();
    component.confirm();
    expect(reverse).toHaveBeenCalledTimes(1);
    component.choosePlace({
      id: 'b',
      label: 'Lain',
      address: 'Bandung',
      point: { latitude: -6.9, longitude: 107.6 },
    });
    resolve({ point: { latitude: -6.2, longitude: 106.8 }, label: 'Lama', address: jakarta });
    await Promise.resolve();
    fixture.detectChanges();
    expect(emit).not.toHaveBeenCalled();
    reverse.mockResolvedValue({
      point: { latitude: -6.9, longitude: 107.6 },
      label: 'Baru',
      address: bandung,
    });
    component.confirm();
    await Promise.resolve();
    expect(emit).toHaveBeenCalledWith(bandung);
  });

  it('explains an invalid coordinate instead of moving the pin', async () => {
    const { component, fixture } = await render();
    component.setLatitude('-200');
    component.setLongitude('106');
    component.applyCoordinates();
    fixture.detectChanges();
    expect(component.draft()).toBeNull();
    expect(fixture.nativeElement.querySelector('[role="alert"]').textContent).toContain(
      'latitude -90 sampai 90',
    );
  });

  it('reopens with the saved pin, can undo a move and remove the pin', async () => {
    const saved = { latitude: -6.2, longitude: 106.8 };
    const { component, points, fixture } = await render(saved, 'MOVING');
    expect(component.draft()).toEqual(saved);
    expect(component.status()).toContain('-6.200000, 106.800000');
    expect(fixture.nativeElement.textContent).toContain('bukan posisi unit saat ini');
    component.setLatitude('-6.3');
    component.setLongitude('106.9');
    component.applyCoordinates();
    component.discard();
    expect(component.draft()).toEqual(saved);
    component.remove();
    expect(points).toEqual([null]);
  });

  it('asks for a second look when the address moves to another region', async () => {
    const { component, fixture } = await render({ latitude: -6.2, longitude: 106.8 });
    expect(component.recheck()).toBe(false);
    fixture.componentRef.setInput('address', bandung);
    fixture.detectChanges();
    expect(component.recheck()).toBe(true);
    expect(fixture.nativeElement.textContent).toContain('Wilayah alamat berubah');
    component.confirmAfterRecheck();
    expect(component.recheck()).toBe(false);
  });

  it('reports a mode choice to the form without deciding by category', async () => {
    const { fixture, modes } = await render();
    const moving = fixture.nativeElement.querySelector('input[value="MOVING"]') as HTMLInputElement;
    moving.click();
    expect(modes).toEqual(['MOVING']);
  });

  it('shows a manual fallback when the map tiles cannot load', async () => {
    const { component, fixture } = await render();
    component.tilesFailed.set(true);
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Peta tidak dapat dimuat');
    component.retryTiles();
    expect(component.tilesFailed()).toBe(false);
  });

  it('auto-confirms pin from address search without recheck and reveals search via Edit titik', async () => {
    const { component, points, fixture } = await render();
    fixture.componentRef.setInput('showSearch', false);
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('app-place-search')).toBeNull();

    const selectedPlace = {
      id: 'osm-1',
      label: 'Gedung Sate',
      address: 'Jalan Diponegoro 22, Bandung',
      point: { latitude: -6.9025, longitude: 107.6188 },
    };
    component.applyFromAddress(selectedPlace);
    fixture.componentRef.setInput('point', selectedPlace.point);
    fixture.detectChanges();

    expect(points).toEqual([selectedPlace.point]);
    expect(component.unconfirmed()).toBe(false);
    expect(component.confirmed()).toBe(true);
    expect(fixture.nativeElement.querySelector('.map-frame.is-confirmed')).not.toBeNull();
    expect(fixture.nativeElement.querySelector('.pin-confirmed-badge')).not.toBeNull();

    fixture.componentRef.setInput('address', bandung);
    fixture.detectChanges();
    expect(component.recheck()).toBe(false);

    const actionLabels = [...fixture.nativeElement.querySelectorAll('.pin-actions button')].map(
      (btn: Element) => btn.textContent?.trim(),
    );
    expect(actionLabels).toEqual(['Edit titik', 'Hapus titik']);

    component.startEditPin();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('app-place-search')).not.toBeNull();
  });
});
