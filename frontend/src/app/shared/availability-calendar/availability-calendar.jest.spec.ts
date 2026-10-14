import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { TestBed, ComponentFixture } from '@angular/core/testing';
import { AvailabilityCalendar } from './availability-calendar';
import { toDatetimeLocalValue } from '../../core/rental-booking';

describe('AvailabilityCalendar', () => {
  let fixture: ComponentFixture<AvailabilityCalendar>;
  const start = new Date(2099, 7, 10);
  const end = new Date(2099, 7, 14);
  beforeEach(async () => {
    await TestBed.configureTestingModule({ imports: [AvailabilityCalendar] }).compileComponents();
    fixture = TestBed.createComponent(AvailabilityCalendar);
    fixture.componentRef.setInput('slots', [
      {
        id: 'open',
        assetId: 'asset',
        status: 'AVAILABLE',
        startAt: start.toISOString(),
        endAt: end.toISOString(),
        priceAmount: 100,
        currency: 'IDR',
      },
    ]);
    fixture.componentRef.setInput('durationUnit', 'day');
    fixture.detectChanges();
  });
  afterEach(() => {
    TestBed.resetTestingModule();
  });
  it('starts with one pricing unit, not the entire seller availability', () => {
    const emit = jest.spyOn(fixture.componentInstance.rangeSelected, 'emit');
    fixture.componentInstance.choose(start);
    expect(emit).toHaveBeenCalledWith({
      slotId: 'open',
      startAt: toDatetimeLocalValue(start),
      endAt: toDatetimeLocalValue(new Date(2099, 7, 11)),
    });
  });
  it('allows checkout at the exclusive end boundary and rejects a range beyond it', () => {
    const component = fixture.componentInstance;
    fixture.componentRef.setInput('startAt', toDatetimeLocalValue(start));
    component.mode.set('end');
    fixture.detectChanges();
    expect(component.days().find((day) => day.date.getTime() === end.getTime())?.available).toBe(
      true,
    );
    const emit = jest.spyOn(component.rangeSelected, 'emit');
    component.choose(new Date(2099, 7, 15));
    expect(emit).not.toHaveBeenCalled();
    expect(component.message()).toContain('tidak tersedia');
    component.choose(end);
    expect(emit).toHaveBeenCalledWith({
      slotId: 'open',
      startAt: toDatetimeLocalValue(start),
      endAt: toDatetimeLocalValue(end),
    });
  });
  it('does not allow a range to bridge an occupied gap', () => {
    fixture.componentRef.setInput('slots', [
      { id: 'first', startAt: start.toISOString(), endAt: new Date(2099, 7, 11).toISOString() },
      { id: 'second', startAt: new Date(2099, 7, 12).toISOString(), endAt: end.toISOString() },
    ]);
    fixture.componentRef.setInput('startAt', toDatetimeLocalValue(start));
    fixture.componentInstance.mode.set('end');
    fixture.detectChanges();
    const emit = jest.spyOn(fixture.componentInstance.rangeSelected, 'emit');
    fixture.componentInstance.choose(new Date(2099, 7, 13));
    expect(emit).not.toHaveBeenCalled();
  });

  it('distinguishes booked days without exposing another buyer', () => {
    fixture.componentRef.setInput('slots', [
      {
        id: 'reserved',
        status: 'RESERVED',
        startAt: start.toISOString(),
        endAt: end.toISOString(),
      },
    ]);
    fixture.detectChanges();
    const booked = fixture.nativeElement.querySelector('button.reserved') as HTMLButtonElement;
    expect(booked.disabled).toBe(true);
    expect(booked.getAttribute('aria-label')).toContain('dipesan');
    expect(fixture.nativeElement.textContent).toContain('Dipesan');
  });
});
