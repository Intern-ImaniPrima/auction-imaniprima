import { afterEach, describe, expect, it } from '@jest/globals';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { ListingLocationMode, MapPoint } from '../../core/models';
import { RegionAddress } from '../../core/region-address';
import { LocationPicker, parsePoint, samePoint } from './location-picker';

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
    expect(fixture.nativeElement.textContent).toContain('belum dikonfirmasi');
    component.confirm();
    expect(points).toEqual([{ latitude: -6.175392, longitude: 106.827153 }]);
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
});
