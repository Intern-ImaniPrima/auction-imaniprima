import { describe, expect, it, jest } from '@jest/globals';
import { FormControl } from '@angular/forms';
import { TestBed } from '@angular/core/testing';
import { DateTimeField } from './date-time-field';

describe('DateTimeField', () => {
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
