import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { TestBed, ComponentFixture } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting, HttpTestingController } from '@angular/common/http/testing';
import { AddressPicker } from './address-picker';

describe('AddressPicker', () => {
  let fixture: ComponentFixture<AddressPicker>;
  let http: HttpTestingController;
  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [AddressPicker],
      providers: [provideHttpClient(), provideHttpClientTesting()],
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
});
