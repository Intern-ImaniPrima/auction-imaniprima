import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { TestBed, ComponentFixture } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting, HttpTestingController } from '@angular/common/http/testing';
import { AddressPicker } from './address-picker';
import { signal } from '@angular/core';
import { MapServices } from '../../core/map-services';

describe('AddressPicker', () => {
  let fixture: ComponentFixture<AddressPicker>;
  let http: HttpTestingController;
  const fullAddress = {
    provinceCode: '31',
    province: 'DKI Jakarta',
    regencyCode: '31.71',
    regency: 'Jakarta Pusat',
    districtCode: '31.71.01',
    district: 'Gambir',
    villageCode: '31.71.01.1001',
    village: 'Gambir',
    street: 'Jalan Medan Merdeka Utara',
  };
  const place = {
    id: 'monas',
    label: 'Monas',
    address: 'Jakarta',
    point: { latitude: -6.1754, longitude: 106.8272 },
  };
  let maps: {
    configuration: ReturnType<typeof signal>;
    load: ReturnType<typeof jest.fn<MapServices['load']>>;
    reverse: ReturnType<typeof jest.fn<MapServices['reverse']>>;
  };
  beforeEach(async () => {
    const config = { provider: 'osm' as const, browserKey: null, searchEnabled: true };
    maps = {
      configuration: signal(config),
      load: jest.fn<MapServices['load']>().mockResolvedValue(config),
      reverse: jest.fn<MapServices['reverse']>(),
    };
    await TestBed.configureTestingModule({
      imports: [AddressPicker],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: MapServices, useValue: maps },
      ],
    }).compileComponents();
    fixture = TestBed.createComponent(AddressPicker);
    http = TestBed.inject(HttpTestingController);
    fixture.detectChanges();
  });
  afterEach(() => {
    http.verify();
    TestBed.resetTestingModule();
  });
  it('clears descendant selections when a parent changes', () => {
    const component = fixture.componentInstance;
    component.selected.set([
      { code: '31', name: 'Jakarta' },
      { code: '31.71', name: 'Pusat' },
      { code: '31.71.01', name: 'Gambir' },
      { code: '31.71.01.1001', name: 'Gambir' },
    ]);
    component.street.set('Jalan Lama 1');
    const emit = jest.spyOn(component.changed, 'emit');
    component.choose({ code: '32', name: 'Jawa Barat' });
    expect(component.selected().slice(1)).toEqual([null, null, null]);
    expect(emit).toHaveBeenCalledWith(null);
    http.expectOne('/api/v1/meta/regions/regencies?parent=32').flush({ data: [] });
  });
  it('fills verified map suggestions and leaves unknown child regions empty', () => {
    const emit = jest.spyOn(fixture.componentInstance.changed, 'emit');
    fixture.componentRef.setInput('suggestion', {
      provinceCode: '31',
      province: 'DKI Jakarta',
      street: 'Jalan A 12',
    });
    fixture.detectChanges();
    expect(fixture.componentInstance.selected()).toEqual([
      { code: '31', name: 'DKI Jakarta' },
      null,
      null,
      null,
    ]);
    expect(fixture.componentInstance.street()).toBe('Jalan A 12');
    expect(emit).toHaveBeenCalledWith(null);
    fixture.componentRef.setInput('suggestion', {
      provinceCode: '31',
      province: 'DKI Jakarta',
      regencyCode: '31.74',
      regency: 'Jakarta Selatan',
      districtCode: '31.74.04',
      district: 'Pasar Minggu',
      villageCode: '31.74.04.1001',
      village: 'Cilandak Timur',
      street: 'Jalan A 12',
    });
    fixture.detectChanges();
    expect(emit).toHaveBeenLastCalledWith(
      expect.objectContaining({ villageCode: '31.74.04.1001', street: 'Jalan A 12' }),
    );
  });
  it('supports searchable options and retry on directory failure', () => {
    const component = fixture.componentInstance;
    component.load();
    http
      .expectOne('/api/v1/meta/regions/provinces')
      .flush({}, { status: 503, statusText: 'Unavailable' });
    expect(component.failed()).toBe(true);
    component.load();
    http.expectOne('/api/v1/meta/regions/provinces').flush({
      data: [
        { code: '31', name: 'DKI Jakarta' },
        { code: '32', name: 'Jawa Barat' },
      ],
    });
    component.query.set('jakarta');
    expect(component.filtered()).toEqual([{ code: '31', name: 'DKI Jakarta' }]);
    expect(component.failed()).toBe(false);
  });
  it('search selection fills all matching official regions and the street', async () => {
    maps.reverse.mockResolvedValue({ point: place.point, label: 'Monas', address: fullAddress });
    const component = fixture.componentInstance;
    const emit = jest.spyOn(component.changed, 'emit');
    const selected = jest.spyOn(component.placeSelected, 'emit');
    await component.choosePlace(place);
    fixture.detectChanges();
    expect(selected).toHaveBeenCalledWith(place);
    expect(component.selected().map((r) => r?.code)).toEqual([
      '31',
      '31.71',
      '31.71.01',
      '31.71.01.1001',
    ]);
    expect(component.street()).toBe(fullAddress.street);
    expect(emit).toHaveBeenLastCalledWith(fullAddress);
    expect(component.addressNotice()).toContain('terisi');
  });
  it('ignores a stale map response after the user edits the address', async () => {
    let resolve!: (value: Awaited<ReturnType<MapServices['reverse']>>) => void;
    maps.reverse.mockImplementation(
      () =>
        new Promise((done) => {
          resolve = done;
        }),
    );
    const component = fixture.componentInstance;
    const pending = component.choosePlace(place);
    await Promise.resolve();
    component.updateStreet({ target: { value: 'Alamat manual 123' } } as unknown as Event);
    resolve({ point: place.point, label: 'Monas', address: fullAddress });
    await pending;
    expect(component.street()).toBe('Alamat manual 123');
    expect(component.resolvingAddress()).toBe(false);
  });
  it('preserves partially autofilled regions when the parent echoes an incomplete address', async () => {
    fixture.componentRef.setInput('initial', fullAddress);
    fixture.detectChanges();
    maps.reverse.mockResolvedValue({
      point: place.point,
      label: 'Monas',
      address: { provinceCode: '32', province: 'Jawa Barat', street: 'Jalan Baru 1' },
    });
    const component = fixture.componentInstance;
    component.changed.subscribe((value) => fixture.componentRef.setInput('initial', value));
    await component.choosePlace(place);
    fixture.detectChanges();
    expect(component.selected()[0]?.name).toBe('Jawa Barat');
    expect(component.selected().slice(1)).toEqual([null, null, null]);
    expect(component.street()).toBe('Jalan Baru 1');
  });
  it('keeps manual entry usable on geocoding failure', async () => {
    maps.reverse.mockRejectedValue(new Error('unavailable'));
    const component = fixture.componentInstance;
    component.street.set('Alamat yang sudah ditulis');
    await component.choosePlace(place);
    expect(component.street()).toBe('Alamat yang sudah ditulis');
    expect(component.addressNotice()).toContain('manual');
    expect(component.resolvingAddress()).toBe(false);
  });
  it('does not reapply an older map suggestion over a manual street correction', () => {
    fixture.componentRef.setInput('suggestion', fullAddress);
    fixture.detectChanges();
    fixture.componentInstance.updateStreet({
      target: { value: 'Jalan Medan Merdeka Utara 12, pintu timur' },
    } as unknown as Event);
    fixture.detectChanges();
    expect(fixture.componentInstance.street()).toBe('Jalan Medan Merdeka Utara 12, pintu timur');
  });

  it('highlights the first missing region after partial autofill and clears attention once completed', async () => {
    maps.reverse.mockResolvedValue({
      point: place.point,
      label: 'Kawasan Monas',
      address: {
        provinceCode: '31',
        province: 'DKI Jakarta',
        regencyCode: '31.71',
        regency: 'Jakarta Pusat',
        street: 'Jalan Merdeka',
      },
    });
    const component = fixture.componentInstance;
    await component.choosePlace(place);
    fixture.detectChanges();

    expect(component.attentionStage()).toBe(2);
    expect(component.addressNotice()).toContain('Kecamatan');
    const fields = fixture.nativeElement.querySelectorAll('.region-field');
    const buttons = fixture.nativeElement.querySelectorAll('.region-field button');
    expect(buttons[0].classList.contains('is-filled')).toBe(true);
    expect(buttons[1].classList.contains('is-filled')).toBe(true);
    expect(buttons[2].classList.contains('is-empty')).toBe(true);
    expect(buttons[2].classList.contains('needs-attention')).toBe(true);
    expect(buttons[0].classList.contains('needs-attention')).toBe(false);
    expect(fields[0].querySelector('.field-state')).toBeNull();
    expect(fields[1].querySelector('.field-state')).toBeNull();
    expect(fields[2].querySelector('.field-state')?.textContent.trim()).toBe('Perlu diisi');
    expect(fields[3].querySelector('.field-state')?.textContent.trim()).toBe('Belum diisi');

    component.stage.set(2);
    component.choose({ code: '31.71.01', name: 'Gambir' });
    http.expectOne('/api/v1/meta/regions/villages?parent=31.71.01').flush({ data: [] });
    fixture.detectChanges();
    expect(component.attentionStage()).toBe(3);

    component.stage.set(3);
    component.choose({ code: '31.71.01.1001', name: 'Gambir' });
    fixture.detectChanges();
    expect(component.attentionStage()).toBeNull();
  });

  it('uses non-administrative place label when street is empty and highlights street when missing', async () => {
    maps.reverse.mockResolvedValue({
      point: place.point,
      label: 'Bintaro Plaza',
      address: {
        ...fullAddress,
        street: '',
      },
    });
    const component = fixture.componentInstance;
    await component.choosePlace({ ...place, label: 'Bintaro Plaza' });
    fixture.detectChanges();
    expect(component.street()).toBe('Bintaro Plaza');
    expect(component.attentionStage()).toBeNull();

    maps.reverse.mockResolvedValue({
      point: place.point,
      label: 'Gambir',
      address: {
        ...fullAddress,
        street: '',
      },
    });
    await component.choosePlace({ ...place, label: 'Gambir' });
    fixture.detectChanges();
    expect(component.street()).toBe('');
    expect(component.attentionStage()).toBe('street');
    const textarea = fixture.nativeElement.querySelector('.street-field textarea');
    const streetLabel = fixture.nativeElement.querySelector('.street-field label');
    expect(streetLabel.textContent.trim()).toBe('Alamat lengkap');
    expect(streetLabel.getAttribute('for')).toBe(textarea.getAttribute('id'));
    expect(textarea.classList.contains('is-empty')).toBe(true);
    expect(textarea.classList.contains('needs-attention')).toBe(true);
    expect(
      fixture.nativeElement.querySelector('.street-field .field-state')?.textContent.trim(),
    ).toBe('Perlu diisi');

    component.updateStreet({ target: { value: 'Jalan Kesehatan No 12' } } as unknown as Event);
    fixture.detectChanges();
    expect(component.attentionStage()).toBeNull();
    expect(textarea.classList.contains('is-filled')).toBe(true);
    expect(textarea.classList.contains('is-empty')).toBe(false);
    expect(textarea.classList.contains('needs-attention')).toBe(false);
    expect(fixture.nativeElement.querySelector('.street-field .field-state')).toBeNull();
  });

  it('never fills street with a pasted maps link or coordinates', async () => {
    maps.reverse.mockResolvedValue({
      point: place.point,
      label: 'Jalan Bintaro Utama 3A',
      address: {
        provinceCode: '36',
        province: 'Banten',
        regencyCode: '36.74',
        regency: 'Kota Tangerang Selatan',
        districtCode: '36.74.03',
        district: 'Pondok Aren',
        street: '',
      },
    });
    const component = fixture.componentInstance;
    await component.choosePlace({
      id: 'maps-link',
      label: 'https://maps.app.goo.gl/AnPW5LH8rUFjrPCe7',
      address: 'https://maps.app.goo.gl/AnPW5LH8rUFjrPCe7',
      point: place.point,
    });
    fixture.detectChanges();
    expect(component.street()).toBe('');
    expect(component.attentionStage()).toBe(3);

    await component.choosePlace({
      id: 'coordinates',
      label: '-6.2692, 106.7372',
      address: '-6.2692, 106.7372',
      point: place.point,
    });
    fixture.detectChanges();
    expect(component.street()).toBe('');
  });
});
