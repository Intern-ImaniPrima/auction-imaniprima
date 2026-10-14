import { DatePipe } from '@angular/common';
import { Component, computed, effect, input, output, signal } from '@angular/core';
import {
  LucideChevronLeft,
  LucideChevronRight,
  LucideLockKeyhole,
  LucideCheck,
} from '@lucide/angular';
import { Availability } from '../../core/models';
import { rentalDurationUnitMilliseconds, toDatetimeLocalValue } from '../../core/rental-booking';
import { operatingRangeAllowed, operatingSession } from '../../core/operating-hours';

export interface CalendarRange {
  slotId: string;
  startAt: string;
  endAt: string;
}

@Component({
  selector: 'app-availability-calendar',
  imports: [DatePipe, LucideChevronLeft, LucideChevronRight, LucideLockKeyhole, LucideCheck],
  templateUrl: './availability-calendar.html',
  styleUrl: './availability-calendar.scss',
})
export class AvailabilityCalendar {
  readonly slots = input<Availability[]>([]);
  readonly startAt = input('');
  readonly endAt = input('');
  readonly durationUnit = input<string | null | undefined>('hour');
  readonly rangeSelected = output<CalendarRange>();
  readonly month = signal(new Date(new Date().getFullYear(), new Date().getMonth(), 1));
  readonly mode = signal<'start' | 'end'>('start');
  readonly message = signal('');
  readonly weekdays = ['Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab', 'Min'];
  readonly sessionOnly = computed(() => {
    const start = new Date(this.startAt());
    const selected = this.slots().find(
      (slot) =>
        slot.status === 'AVAILABLE' &&
        new Date(slot.startAt) <= start &&
        new Date(slot.endAt) > start,
    );
    return Boolean(selected?.operatingHours);
  });
  readonly days = computed(() => {
    const month = this.month();
    const offset = (month.getDay() + 6) % 7;
    return Array.from({ length: 42 }, (_, index) => {
      const date = new Date(month.getFullYear(), month.getMonth(), index - offset + 1);
      const next = new Date(date.getFullYear(), date.getMonth(), date.getDate() + 1);
      const rangeStart = new Date(this.startAt());
      const rangeEnd = new Date(
        date.getFullYear(),
        date.getMonth(),
        date.getDate(),
        rangeStart.getHours(),
        rangeStart.getMinutes(),
      );
      const isEnd =
        !this.sessionOnly() &&
        this.mode() === 'end' &&
        Number.isFinite(rangeStart.getTime()) &&
        rangeEnd > rangeStart;
      const available = isEnd
        ? this.slots().some(
            (slot) =>
              slot.status === 'AVAILABLE' &&
              new Date(slot.startAt) <= rangeStart &&
              new Date(slot.endAt) >= rangeEnd &&
              operatingRangeAllowed(slot, rangeStart, rangeEnd),
          )
        : this.slots().some((slot) => {
            const session = operatingSession(slot, date);
            return Boolean(session && session.end.getTime() > Date.now());
          });
      const inRange =
        this.startAt() &&
        this.endAt() &&
        date < new Date(this.endAt()) &&
        next > new Date(this.startAt());
      return {
        date,
        current: date.getMonth() === month.getMonth(),
        available: available && next.getTime() > Date.now(),
        selected: Boolean(inRange),
        reserved: this.slots().some(
          (slot) =>
            slot.status === 'RESERVED' &&
            new Date(slot.startAt) < next &&
            new Date(slot.endAt) > date,
        ),
      };
    });
  });

  constructor() {
    effect(() => {
      const first = this.slots()[0];
      if (!first) return;
      const start = new Date(Math.max(Date.now(), new Date(first.startAt).getTime()));
      this.month.set(new Date(start.getFullYear(), start.getMonth(), 1));
    });
  }

  moveMonth(delta: number): void {
    const value = this.month();
    this.month.set(new Date(value.getFullYear(), value.getMonth() + delta, 1));
  }

  choose(date: Date): void {
    this.message.set('');
    const start = new Date(this.startAt());
    if (!this.sessionOnly() && this.mode() === 'end' && Number.isFinite(start.getTime())) {
      const end = new Date(
        date.getFullYear(),
        date.getMonth(),
        date.getDate(),
        start.getHours(),
        start.getMinutes(),
      );
      const slot = this.slots().find(
        (item) =>
          item.status === 'AVAILABLE' &&
          new Date(item.startAt) <= start &&
          new Date(item.endAt) >= end &&
          operatingRangeAllowed(item, start, end),
      );
      if (end > start && slot) {
        this.rangeSelected.emit({
          slotId: slot.id,
          startAt: this.startAt(),
          endAt: toDatetimeLocalValue(end),
        });
        this.mode.set('start');
        return;
      }
      if (end.getTime() !== start.getTime()) {
        this.message.set(
          'Rentang ini tidak tersedia. Pilih tanggal selesai di dalam ketersediaan yang sama.',
        );
        return;
      }
    }
    const slot = this.slots().find((item) => {
      const session = operatingSession(item, date);
      return Boolean(session && session.end.getTime() > Date.now());
    });
    if (!slot) return;
    const session = operatingSession(slot, date);
    if (!session) return;
    const step = 30 * 60 * 1000;
    const from = new Date(
      Math.ceil(Math.max(date.getTime(), session.start.getTime(), Date.now() + 60000) / step) *
        step,
    );
    const duration =
      rentalDurationUnitMilliseconds(this.durationUnit()) ||
      new Date(slot.endAt).getTime() - from.getTime();
    const until = new Date(
      Math.min(
        from.getTime() + duration,
        slot.operatingHours ? session.end.getTime() : new Date(slot.endAt).getTime(),
      ),
    );
    if (until <= from) return;
    this.rangeSelected.emit({
      slotId: slot.id,
      startAt: toDatetimeLocalValue(from),
      endAt: toDatetimeLocalValue(until),
    });
    this.mode.set(slot.operatingHours ? 'start' : 'end');
  }
}
