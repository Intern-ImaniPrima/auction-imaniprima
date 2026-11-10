import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { of, throwError } from 'rxjs';
import { TrackingApiService, TrackingCandidatePage } from '../../core/tracking-api.service';
import { OrderUnitPicker } from './order-unit-picker';

const page: TrackingCandidatePage = {
  requiredQuantity: 2,
  items: [
    { id: 'a', label: 'Truk A', selected: false, selectable: true, reason: null },
    { id: 'b', label: 'Truk B', selected: false, selectable: true, reason: null },
    { id: 'c', label: 'Truk C', selected: false, selectable: false, reason: 'Pesanan lain' },
  ],
  meta: { page: 1, limit: 50, total: 3, totalPages: 1 },
};
describe('OrderUnitPicker', () => {
  const candidates = jest.fn<TrackingApiService['candidates']>();
  beforeEach(() => {
    candidates.mockReset().mockReturnValue(of(page));
    TestBed.configureTestingModule({
      imports: [OrderUnitPicker],
      providers: [provideRouter([]), { provide: TrackingApiService, useValue: { candidates } }],
    });
  });
  function render() {
    const fixture = TestBed.createComponent(OrderUnitPicker);
    fixture.componentRef.setInput('targetType', 'RENTAL_ORDER');
    fixture.componentRef.setInput('targetId', 'order');
    fixture.componentRef.setInput('requiredQuantity', 2);
    const emitted: (string[] | null)[] = [];
    fixture.componentInstance.selectedChange.subscribe((value) => emitted.push(value));
    fixture.detectChanges();
    return { fixture, component: fixture.componentInstance, emitted };
  }
  it('emits only a complete selection and ignores unavailable units', () => {
    const { component, emitted } = render();
    component.toggle('c', true);
    expect(component.selected()).toEqual([]);
    component.toggle('a', true);
    expect(emitted.at(-1)).toBeNull();
    component.toggle('b', true);
    expect(emitted.at(-1)).toEqual(['a', 'b']);
    component.toggle('a', false);
    expect(emitted.at(-1)).toBeNull();
  });
  it('retains a chosen unit while loading a subsequent page', () => {
    const { component } = render();
    component.toggle('a', true);
    candidates.mockReturnValue(
      of({ ...page, items: [], meta: { ...page.meta, page: 2, totalPages: 2 } }),
    );
    component.load(2);
    expect(component.selected()).toEqual(['a']);
    expect(component.units()).toHaveLength(3);
  });
  it('shows a recoverable failure and does not emit a valid selection', () => {
    candidates.mockReturnValue(throwError(() => new Error('offline')));
    const { fixture, component, emitted } = render();
    expect(fixture.nativeElement.textContent).toContain('belum dapat dimuat');
    expect(emitted.at(-1)).toBeNull();
    candidates.mockReturnValue(of(page));
    component.load(1);
    expect(component.error()).toBeNull();
  });
});
