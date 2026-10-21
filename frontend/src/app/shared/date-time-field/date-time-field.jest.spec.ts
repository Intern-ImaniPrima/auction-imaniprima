import { describe, expect, it, jest } from '@jest/globals';
import { FormControl } from '@angular/forms';
import { TestBed } from '@angular/core/testing';
import { DateTimeField } from './date-time-field';

describe('DateTimeField', () => {
  it('disables out-of-bound hours/minutes on boundary dates, not just the date picker', () => {
    const field = new DateTimeField();
    field.min = '2099-10-20T11:17';
    field.max = '2099-10-21T15:23';
    field.writeValue('2099-10-20T12:00');
    expect(field.hourAllowed('10')).toBe(false);
    expect(field.hourAllowed('11')).toBe(true);
    field.setPart('hour', '11');
    expect(field.minute()).toBe('17');
    expect(field.timeAllowed('11:16')).toBe(false);
    field.writeValue('2099-10-21T15:23');
    expect(field.hourAllowed('16')).toBe(false);
    expect(field.timeAllowed('15:24')).toBe(false);
    expect(field.validate(new FormControl('2099-02-30T09:00'))).toEqual({ dateTime: true });
  });
  it('uses the shared calendar in opt-in mode without a native date popup or manual bypass', async () => {
    await TestBed.configureTestingModule({ imports: [DateTimeField] }).compileComponents();
    const fixture = TestBed.createComponent(DateTimeField);
    fixture.componentRef.setInput('calendarDate', true);
    const field = fixture.componentInstance;
    field.writeValue('2099-08-10T09:17');
    const request = jest.spyOn(field.dateRequested, 'emit');
    const change = jest.fn();
    field.registerOnChange(change);
    fixture.detectChanges();
    const input = fixture.nativeElement.querySelector('input') as HTMLInputElement;
    expect(input.type).toBe('text');
    expect(input.readOnly).toBe(true);
    expect(input.value).toBe('10/08/2099');
    input.click();
    expect(request).toHaveBeenCalledTimes(1);
    field.setPart('date', '2099-08-11');
    expect(change).not.toHaveBeenCalled();
    expect(field.date()).toBe('2099-08-10');
    TestBed.resetTestingModule();
  });

  it('disables unavailable clock options, rejects forced values and selects a valid minute when changing hours', () => {
    const field = new DateTimeField();
    field.allowedTimes = ['09:17', '10:30', '10:31'];
    field.writeValue('2099-08-10T09:17');
    const change = jest.fn();
    field.registerOnChange(change);
    expect(field.hourAllowed('08')).toBe(false);
    field.setPart('hour', '08');
    expect(change).not.toHaveBeenCalled();
    field.setPart('hour', '10');
    expect(change).toHaveBeenLastCalledWith('2099-08-10T10:30');
    field.setPart('minute', '00');
    expect(field.minute()).toBe('30');
    expect(field.validate(new FormControl('2099-08-10T10:00'))).toEqual({ dateTimeRange: true });
    expect(field.validate(new FormControl('2099-08-10T10:31'))).toBeNull();
  });

  it('renders the initial selected clock value instead of the first option', async () => {
    await TestBed.configureTestingModule({ imports: [DateTimeField] }).compileComponents();
    const fixture = TestBed.createComponent(DateTimeField);
    fixture.componentRef.setInput('minTime', '09:00');
    fixture.componentRef.setInput('maxTime', '17:00');
    fixture.componentInstance.writeValue('2099-10-15T09:15');
    fixture.detectChanges();
    const selects = fixture.nativeElement.querySelectorAll(
      'select',
    ) as NodeListOf<HTMLSelectElement>;
    expect(selects[0].value).toBe('09');
    expect(selects[1].value).toBe('15');
    expect(selects[0].querySelector<HTMLOptionElement>('option[value="08"]')?.disabled).toBe(true);
    TestBed.resetTestingModule();
  });
  it('preserves an exact minute and emits the existing local datetime contract', () => {
    const field = new DateTimeField();
    const change = jest.fn();
    field.registerOnChange(change);
    field.writeValue('2099-10-22T11:17');
    field.setPart('minute', '45');
    expect(change).toHaveBeenLastCalledWith('2099-10-22T11:45');
    field.setPart('hour', '00');
    expect(change).toHaveBeenLastCalledWith('2099-10-22T00:45');
    expect(field.hours).toHaveLength(24);
    expect(field.minutes).toHaveLength(60);
  });

  it('clears the complete value and honors disabled state', () => {
    const field = new DateTimeField();
    const change = jest.fn();
    field.registerOnChange(change);
    field.writeValue('2099-10-22T09:00');
    field.setPart('date', '');
    expect(change).toHaveBeenLastCalledWith('');
    field.setDisabledState(true);
    field.setPart('date', '2099-10-23');
    expect(field.date()).toBe('');
  });

  it('validates the combined date and time against both bounds', () => {
    const field = new DateTimeField();
    field.min = '2099-10-22T09:15';
    field.max = '2099-10-24T17:30';
    expect(field.validate(new FormControl('2099-10-22T09:14'))).toEqual({ dateTimeRange: true });
    expect(field.validate(new FormControl('2099-10-24T17:31'))).toEqual({ dateTimeRange: true });
    expect(field.validate(new FormControl('2099-10-22T09:15'))).toBeNull();
    expect(field.validate(new FormControl('not-a-date'))).toEqual({ dateTime: true });
  });
});
