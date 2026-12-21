import {
  Component,
  EventEmitter,
  forwardRef,
  Input,
  OnChanges,
  Output,
  signal,
} from '@angular/core';
import { AppIcon } from '../icon/icon';
import {
  AbstractControl,
  ControlValueAccessor,
  NG_VALIDATORS,
  NG_VALUE_ACCESSOR,
  ValidationErrors,
  Validator,
} from '@angular/forms';
import { parseWibDateTime } from '../../core/wib-date-time';

@Component({
  selector: 'app-date-time-field',
  imports: [AppIcon],
  providers: [
    { provide: NG_VALUE_ACCESSOR, useExisting: forwardRef(() => DateTimeField), multi: true },
    { provide: NG_VALIDATORS, useExisting: forwardRef(() => DateTimeField), multi: true },
  ],
  template: `
    <fieldset [disabled]="disabled()">
      <legend>{{ label }}</legend>
      <div class="fields" [class.calendar-date]="calendarDate">
        <label class="date">
          <span>Tanggal</span>
          <input
            [type]="calendarDate ? 'text' : 'date'"
            [readOnly]="calendarDate"
            [attr.aria-label]="label"
            [value]="calendarDate ? formattedDate() : date()"
            [min]="min?.slice(0, 10) || ''"
            [max]="max?.slice(0, 10) || ''"
            (input)="setPart('date', $any($event.target).value)"
            (blur)="touch()"
            (click)="requestDate()"
            (keydown.enter)="calendarDate && requestDate(); calendarDate && $event.preventDefault()"
          />
          @if (calendarDate) {
            <button
              type="button"
              [attr.aria-label]="'Pilih tanggal ' + label"
              (click)="requestDate()"
              title="Pilih tanggal"
            >
              <svg iconCalendar size="16"></svg>
            </button>
          }
        </label>
        <label>
          <span>Jam</span>
          <select
            [attr.aria-label]="'Jam ' + label"
            [value]="hour()"
            (change)="setPart('hour', $any($event.target).value, $any($event.target))"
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
            (change)="setPart('minute', $any($event.target).value, $any($event.target))"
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
  @Input() calendarDate = false;
  @Input() allowedTimes: readonly string[] | null = null;
  @Output() readonly dateRequested = new EventEmitter<void>();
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

  setPart(part: 'date' | 'hour' | 'minute', value: string, target?: HTMLSelectElement): void {
    if (this.disabled()) return;
    if (part === 'date' && this.calendarDate) return;
    if (part === 'hour' && !this.hourAllowed(value)) {
      if (target) target.value = this.hour();
      return;
    }
    if (part === 'minute' && !this.timeAllowed(this.hour() + ':' + value)) {
      if (target) target.value = this.minute();
      return;
    }
    this[part].set(value);
    if (part === 'hour' && !this.timeAllowed(value + ':' + this.minute())) {
      this.minute.set(this.minutes.find((minute) => this.timeAllowed(value + ':' + minute))!);
    }
    this.change(this.date() ? `${this.date()}T${this.hour()}:${this.minute()}` : '');
    this.touch();
  }

  validate(control: AbstractControl): ValidationErrors | null {
    const value = control.value as string;
    if (!value) return null;
    if (!Number.isFinite(parseWibDateTime(value).getTime())) {
      return { dateTime: true };
    }
    if (
      (this.min && value < this.min) ||
      (this.max && value > this.max) ||
      !this.timeAllowed(value.slice(11, 16), value.slice(0, 10))
    ) {
      return { dateTimeRange: true };
    }
    return null;
  }

  hourAllowed(hour: string): boolean {
    return this.minutes.some((minute) => this.timeAllowed(hour + ':' + minute));
  }

  timeAllowed(time: string, date = this.date()): boolean {
    return (
      (!this.allowedTimes || this.allowedTimes.includes(time)) &&
      (!this.minTime || time >= this.minTime) &&
      (!this.maxTime || time <= this.maxTime) &&
      (!date || !this.min || date + 'T' + time >= this.min) &&
      (!date || !this.max || date + 'T' + time <= this.max)
    );
  }

  requestDate(): void {
    if (this.calendarDate && !this.disabled()) this.dateRequested.emit();
  }

  formattedDate(): string {
    return this.date() ? this.date().split('-').reverse().join('/') : 'Pilih tanggal';
  }
}
