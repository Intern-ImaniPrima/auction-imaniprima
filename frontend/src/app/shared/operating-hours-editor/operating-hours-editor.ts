import { Component, forwardRef, signal } from '@angular/core';
import {
  ControlValueAccessor,
  NG_VALIDATORS,
  NG_VALUE_ACCESSOR,
  ValidationErrors,
  Validator,
} from '@angular/forms';
import { OperatingHours } from '../../core/models';
import { validOperatingHours } from '../../core/operating-hours';

@Component({
  selector: 'app-operating-hours-editor',
  providers: [
    {
      provide: NG_VALUE_ACCESSOR,
      useExisting: forwardRef(() => OperatingHoursEditor),
      multi: true,
    },
    { provide: NG_VALIDATORS, useExisting: forwardRef(() => OperatingHoursEditor), multi: true },
  ],
  template: `
    <fieldset [disabled]="disabled()" class="operating-hours">
      <legend>Jam operasional</legend>
      <label class="toggle"
        ><input
          type="checkbox"
          [checked]="enabled()"
          (change)="toggle($any($event.target).checked)"
        />
        Batasi jam pemakaian</label
      >
      @if (enabled()) {
        <div class="weekdays" aria-label="Hari operasional">
          @for (day of days; track day.value) {
            <label
              ><input
                type="checkbox"
                [checked]="selectedDays().includes(day.value)"
                [attr.aria-label]="day.full"
                (change)="toggleDay(day.value)"
              /><span>{{ day.label }}</span></label
            >
          }
        </div>
        <div class="times">
          <label
            >Jam buka
            <select
              aria-label="Jam buka"
              [value]="opensAt()"
              (change)="setTime('opensAt', $any($event.target).value)"
            >
              @for (time of timeOptions(opensAt()); track time) {
                <option [value]="time" [selected]="time === opensAt()">{{ time }}</option>
              }
            </select></label
          >
          <label
            >Jam tutup
            <select
              aria-label="Jam tutup"
              [value]="closesAt()"
              (change)="setTime('closesAt', $any($event.target).value)"
            >
              @for (time of timeOptions(closesAt()); track time) {
                <option [value]="time" [selected]="time === closesAt()">{{ time }}</option>
              }
            </select></label
          >
        </div>
        <small>WIB · Pemakaian dalam satu sesi buka</small>
        @if (!valid()) {
          <p role="alert">Pilih minimal satu hari dan jam tutup setelah jam buka.</p>
        }
      }
    </fieldset>
  `,
  styleUrl: './operating-hours-editor.scss',
})
export class OperatingHoursEditor implements ControlValueAccessor, Validator {
  readonly enabled = signal(false);
  readonly disabled = signal(false);
  readonly opensAt = signal('09:00');
  readonly closesAt = signal('17:00');
  readonly selectedDays = signal([1, 2, 3, 4, 5]);
  readonly days = ['Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu', 'Minggu'].map(
    (full, index) => ({ value: index + 1, label: full.slice(0, 3), full }),
  );
  private readonly baseTimeSlots = Array.from({ length: 48 }, (_, index) => {
    const hour = String(Math.floor(index / 2)).padStart(2, '0');
    const minute = index % 2 === 0 ? '00' : '30';
    return `${hour}:${minute}`;
  });
  timeOptions(current: string): string[] {
    return current && !this.baseTimeSlots.includes(current)
      ? [current, ...this.baseTimeSlots].sort()
      : this.baseTimeSlots;
  }
  private change: (value: OperatingHours | null) => void = () => undefined;
  private touched: () => void = () => undefined;
  private value(): OperatingHours | null {
    return this.enabled()
      ? {
          timeZone: 'Asia/Jakarta',
          daysOfWeek: this.selectedDays(),
          opensAt: this.opensAt(),
          closesAt: this.closesAt(),
        }
      : null;
  }
  valid(): boolean {
    return validOperatingHours(this.value());
  }
  validate(): ValidationErrors | null {
    return this.valid() ? null : { operatingHours: true };
  }
  writeValue(value: OperatingHours | null): void {
    this.enabled.set(Boolean(value));
    this.opensAt.set(value?.opensAt || '09:00');
    this.closesAt.set(value?.closesAt || '17:00');
    this.selectedDays.set(value?.daysOfWeek || [1, 2, 3, 4, 5]);
  }
  registerOnChange(fn: (value: OperatingHours | null) => void): void {
    this.change = fn;
  }
  registerOnTouched(fn: () => void): void {
    this.touched = fn;
  }
  setDisabledState(value: boolean): void {
    this.disabled.set(value);
  }
  toggle(value: boolean): void {
    if (this.disabled()) return;
    this.enabled.set(value);
    this.emit();
  }
  toggleDay(day: number): void {
    if (this.disabled()) return;
    this.selectedDays.update((days) =>
      days.includes(day) ? days.filter((value) => value !== day) : [...days, day].sort(),
    );
    this.emit();
  }
  setTime(part: 'opensAt' | 'closesAt', value: string): void {
    if (this.disabled()) return;
    this[part].set(value);
    this.emit();
  }
  private emit(): void {
    this.change(this.value());
    this.touched();
  }
}
