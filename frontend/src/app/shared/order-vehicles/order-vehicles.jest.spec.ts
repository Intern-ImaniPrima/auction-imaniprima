import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { of } from 'rxjs';

import { TrackingApiService, TrackingCandidatePage } from '../../core/tracking-api.service';
import { OrderVehicles } from './order-vehicles';

const candidates: TrackingCandidatePage = {
  requiredQuantity: 1,
  items: [
    { id: 'unit-a', label: 'CDD 01', selected: true, selectable: true, reason: null },
    { id: 'unit-b', label: 'CDD 02', selected: false, selectable: true, reason: null },
  ],
  meta: { page: 1, limit: 50, total: 2, totalPages: 1 },
};

describe('OrderVehicles', () => {
  afterEach(() => {
    TestBed.resetTestingModule();
  });

  function render(canChange: boolean) {
    const api = {
      candidates: jest.fn<TrackingApiService['candidates']>(() => of(candidates)),
      assigned: jest.fn<TrackingApiService['assigned']>(() =>
        of({ ...candidates, canChange: true, items: [{ id: 'unit-a', label: 'CDD 01' }] }),
      ),
    };
    TestBed.configureTestingModule({
      imports: [OrderVehicles],
      providers: [provideRouter([]), { provide: TrackingApiService, useValue: api }],
    });
    const fixture = TestBed.createComponent(OrderVehicles);
    fixture.componentRef.setInput('targetType', 'RENTAL_ORDER');
    fixture.componentRef.setInput('targetId', 'order-1');
    fixture.componentRef.setInput('requiredQuantity', 1);
    fixture.componentRef.setInput('canChange', canChange);
    fixture.detectChanges();
    return { fixture, api };
  }

  it('names the vehicles serving the order', () => {
    const { fixture } = render(true);
    expect(fixture.nativeElement.querySelector('.vehicles').textContent).toContain('CDD 01');
    expect(fixture.nativeElement.querySelector('.vehicles').textContent).not.toContain('CDD 02');
  });

  it('offers a change only before the schedule starts', () => {
    const { fixture } = render(false);
    expect(fixture.nativeElement.querySelector('button.change')).toBeNull();
    expect(fixture.nativeElement.textContent).toContain('tidak dapat diganti');
  });

  it('saves a different set and keeps Save disabled for the current one', () => {
    const { fixture } = render(true);
    const component = fixture.componentInstance;
    const saved: string[][] = [];
    component.save.subscribe((ids) => saved.push(ids));
    fixture.nativeElement.querySelector('button.change').click();
    fixture.detectChanges();

    component.draft.set(['unit-a']);
    fixture.detectChanges();
    const save = fixture.nativeElement.querySelector('button.save') as HTMLButtonElement;
    expect(save.disabled).toBe(true);

    component.draft.set(['unit-b']);
    fixture.detectChanges();
    expect(save.disabled).toBe(false);
    save.click();
    expect(saved).toEqual([['unit-b']]);
  });

  it('rereads the vehicles and closes the picker after the parent saved', () => {
    const { fixture, api } = render(true);
    fixture.componentInstance.editing.set(true);
    fixture.componentRef.setInput('version', 1);
    fixture.detectChanges();
    expect(fixture.componentInstance.editing()).toBe(false);
    expect(api.assigned).toHaveBeenCalledTimes(2);
  });
});
