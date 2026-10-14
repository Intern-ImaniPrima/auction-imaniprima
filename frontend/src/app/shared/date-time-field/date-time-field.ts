import { Component, forwardRef, Input, OnChanges, signal } from '@angular/core';
import {
  AbstractControl,
  ControlValueAccessor,
  NG_VALIDATORS,
  NG_VALUE_ACCESSOR,
  ValidationErrors,
  Validator,
} from '@angular/forms';

@Component({
  selector: 'app-date-time-field',
  providers: [
    { provide: NG_VALUE_ACCESSOR, useExisting: forwardRef(() => DateTimeField), multi: true },
    { provide: NG_VALIDATORS, useExisting: forwardRef(() => DateTimeField), multi: true },
  ],
  template: `
    <fieldset [disabled]="disabled()">
      <legend>{{ label }}</legend>
      <div class="fields">
        <label class="date">
          <span>Tanggal</span>
          <input
            type="date"
            [attr.aria-label]="label"
            [value]="date()"
            [min]="min?.slice(0, 10) || ''"
            [max]="max?.slice(0, 10) || ''"
            (input)="setPart('date', $any($event.target).value)"
            (blur)="touch()"
          />
        </label>
        <label>
          <span>Jam</span>
          <select
            [attr.aria-label]="'Jam ' + label"
            [value]="hour()"
            (change)="setPart('hour', $any($event.target).value)"
            (blur)="touch()"
          >
            @for (value of hours; track value) {
              <option
                [value]="value"
                [selected]="value === hour()"
                [disabled]="!hourAllowed(value)"
              >
                {{ value }}
              </option>
            }
          </select>
        </label>
        <span class="separator" aria-hidden="true">:</span>
        <label>
          <span>Menit</span>
          <select
            [attr.aria-label]="'Menit ' + label"
            [value]="minute()"
            (change)="setPart('minute', $any($event.target).value)"
            (blur)="touch()"
          >
            @for (value of minutes; track value) {
              <option
                [value]="value"
                [selected]="value === minute()"
                [disabled]="!timeAllowed(hour() + ':' + value)"
              >
                {{ value }}
              </option>
            }
          </select>
        </label>
      </div>
    </fieldset>
  `,
  styleUrl: './date-time-field.scss',
})
export class DateTimeField implements ControlValueAccessor, Validator, OnChanges {
  @Input() label = 'Waktu';
  @Input() min: string | null = null;
  @Input() max: string | null = null;
  @Input() minTime: string | null = null;
  @Input() maxTime: string | null = null;
  readonly date = signal('');
  readonly hour = signal('09');
  readonly minute = signal('00');
  readonly disabled = signal(false);
  readonly hours = Array.from({ length: 24 }, (_, index) => String(index).padStart(2, '0'));
  readonly minutes = Array.from({ length: 60 }, (_, index) => String(index).padStart(2, '0'));
  private change: (value: string) => void = () => undefined;
  private validatorChange: () => void = () => undefined;
  touch: () => void = () => undefined;

  ngOnChanges(): void {
    this.validatorChange();
  }

  writeValue(value: string | null): void {
    this.date.set(value?.slice(0, 10) || '');
    this.hour.set(value?.slice(11, 13) || '09');
    this.minute.set(value?.slice(14, 16) || '00');
  }

  registerOnChange(fn: (value: string) => void): void {
    this.change = fn;
  }
  registerOnTouched(fn: () => void): void {
    this.touch = fn;
  }
  registerOnValidatorChange(fn: () => void): void {
    this.validatorChange = fn;
  }
  setDisabledState(value: boolean): void {
    this.disabled.set(value);
  }

  setPart(part: 'date' | 'hour' | 'minute', value: string): void {
    if (this.disabled()) return;
    this[part].set(value);
    this.change(this.date() ? `${this.date()}T${this.hour()}:${this.minute()}` : '');
    this.touch();
  }

  validate(control: AbstractControl): ValidationErrors | null {
    const value = control.value as string;
    if (!value) return null;
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value) || !Number.isFinite(Date.parse(value))) {
      return { dateTime: true };
    }
    if (
      (this.min && value < this.min) ||
      (this.max && value > this.max) ||
      !this.timeAllowed(value.slice(11, 16))
    ) {
      return { dateTimeRange: true };
    }
    return null;
  }

  hourAllowed(hour: string): boolean {
    return (
      (!this.minTime || hour >= this.minTime.slice(0, 2)) &&
      (!this.maxTime || hour <= this.maxTime.slice(0, 2))
    );
  }

  timeAllowed(time: string): boolean {
    return (!this.minTime || time >= this.minTime) && (!this.maxTime || time <= this.maxTime);
  }
}
