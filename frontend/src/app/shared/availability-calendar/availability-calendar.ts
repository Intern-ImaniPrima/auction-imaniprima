import { DatePipe } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  ElementRef,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { interval, map } from 'rxjs';
import { AppIcon } from '../icon/icon';
import { Availability } from '../../core/models';
import { availableQuantity } from '../../core/rental-capacity';
import { rentalDurationUnitMilliseconds } from '../../core/rental-booking';
import { parseWibDateTime, wibDateTime as toDatetimeLocalValue } from '../../core/wib-date-time';
import {
  operatingDateKey,
  operatingRangeAllowed,
  operatingSession,
} from '../../core/operating-hours';

export interface CalendarRange {
  slotId: string;
  startAt: string;
  endAt: string;
}

export type TimeChipState = 'available' | 'booked' | 'past' | 'closed';

export interface TimeChip {
  start: Date;
  end: Date;
  state: TimeChipState;
  slotId: string | null;
  selected: boolean;
  /** Free units for multi-unit listings; null for single-resource listings. */
  units: number | null;
}

const HOUR = 3_600_000;
const DAY = 86_400_000;

@Component({
  selector: 'app-availability-calendar',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DatePipe, AppIcon],
  templateUrl: './availability-calendar.html',
  styleUrl: './availability-calendar.scss',
})
export class AvailabilityCalendar {
  private readonly element = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly now = toSignal(interval(30_000).pipe(map(() => Date.now())), {
    initialValue: Date.now(),
  });
  readonly slots = input<Availability[]>([]);
  readonly startAt = input('');
  readonly endAt = input('');
  readonly durationUnit = input<string | null | undefined>('hour');
  /** Units the Buyer wants; multi-unit hours and days need at least this many free units. */
  readonly quantity = input(1);
  /** Multi-unit listings report capacity per window instead of exclusive reserved rows. */
  readonly pooled = computed(() =>
    this.slots().some((slot) => (slot.totalQuantity ?? 1) > 1 || Boolean(slot.capacitySegments)),
  );
  /**
   * Exclusive reservations only. On a multi-unit listing every RESERVED row is already counted
   * in capacitySegments (the public calendar omits the pooled flag), so none closes a date or hour.
   */
  private readonly exclusiveReservations = computed(() =>
    this.pooled()
      ? []
      : this.slots().filter((slot) => slot.status === 'RESERVED' && !slot.pooledReservation),
  );
  readonly rangeSelected = output<CalendarRange>();
  // Calendar cells are civil-date UTC tokens; actual reservations are WIB instants.
  readonly month = signal(new Date(toDatetimeLocalValue(Date.now()).slice(0, 7) + '-01T00:00:00Z'));
  readonly mode = signal<'start' | 'end'>('start');
  readonly message = signal('');
  /** Start of a selection made on the hour board; only such a start can be extended. */
  private readonly boardAnchor = signal<number | null>(null);
  readonly weekdays = ['Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab', 'Min'];
  readonly sessionOnly = computed(() => {
    const start = parseWibDateTime(this.startAt());
    const selected = this.slots().find(
      (slot) =>
        slot.status === 'AVAILABLE' &&
        new Date(slot.startAt) <= start &&
        new Date(slot.endAt) > start,
    );
    return Boolean(selected?.operatingHours);
  });
  readonly days = computed(() => {
    const now = this.now();
    const month = this.month();
    const offset = (month.getUTCDay() + 6) % 7;
    return Array.from({ length: 42 }, (_, index) => {
      const date = new Date(
        Date.UTC(month.getUTCFullYear(), month.getUTCMonth(), index - offset + 1),
      );
      const dayStart = parseWibDateTime(date.toISOString().slice(0, 10) + 'T00:00');
      const next = new Date(dayStart.getTime() + 86400000);
      const rangeStart = parseWibDateTime(this.startAt());
      const isEnd =
        !this.sessionOnly() && this.mode() === 'end' && Number.isFinite(rangeStart.getTime());
      const available = isEnd
        ? Boolean(this.endRangeForDate(date))
        : this.slots().some((slot) => {
            const session = operatingSession(slot, date);
            if (!session) return false;
            const earliest =
              Math.ceil(Math.max(session.start.getTime(), now + 60_000) / 60_000) * 60_000;
            const latest = Math.floor(session.end.getTime() / 60_000) * 60_000;
            if (earliest >= latest) return false;
            if (!slot.capacitySegments?.length) return true;
            return slot.capacitySegments.some(
              (segment) =>
                Date.parse(segment.startAt) < latest &&
                Date.parse(segment.endAt) > earliest &&
                segment.availableQuantity >= this.quantity(),
            );
          });
      const inRange =
        this.startAt() &&
        this.endAt() &&
        dayStart < parseWibDateTime(this.endAt()) &&
        next > rangeStart;
      return {
        date,
        current: date.getUTCMonth() === month.getUTCMonth(),
        available: available && next.getTime() > now,
        selected: Boolean(inRange && available && next.getTime() > now),
        // A past date is history: it shows as past, not as booked by someone.
        reserved:
          next.getTime() > now &&
          (this.exclusiveReservations().some(
            (slot) => new Date(slot.startAt) < next && new Date(slot.endAt) > dayStart,
          ) ||
            this.slots().some((slot) =>
              (slot.capacitySegments || []).some(
                (segment) =>
                  segment.reservedQuantity > 0 &&
                  Date.parse(segment.startAt) < next.getTime() &&
                  Date.parse(segment.endAt) > dayStart.getTime(),
              ),
            )),
      };
    });
  });

  // Sub-day rentals and operating-hour sessions are booked by the hour, so a partly booked
  // date stays open and the hour list shows which hours another booking already holds.
  readonly hourly = computed(() => {
    const unit = rentalDurationUnitMilliseconds(this.durationUnit());
    return this.sessionOnly() || Boolean(unit && unit < DAY);
  });
  readonly scheduleDate = computed(() => {
    const start = parseWibDateTime(this.startAt());
    return Number.isFinite(start.getTime()) ? operatingDateKey(start) : null;
  });
  readonly timeChips = computed<TimeChip[]>(() => {
    const key = this.scheduleDate();
    if (!key || !this.hourly()) return [];
    const now = this.now();
    const date = new Date(`${key}T00:00:00Z`);
    const dayStart = new Date(`${key}T00:00:00+07:00`).getTime();
    const dayEnd = dayStart + DAY;
    const sessions = this.slots().flatMap((slot) => {
      const session = operatingSession(slot, date);
      return session ? [{ slot, start: session.start.getTime(), end: session.end.getTime() }] : [];
    });
    const reserved = this.exclusiveReservations()
      .map((slot) => ({
        start: Math.max(dayStart, Date.parse(slot.startAt)),
        end: Math.min(dayEnd, Date.parse(slot.endAt)),
      }))
      .filter((range) => range.start < range.end);
    const hours = this.slots().find((slot) => slot.operatingHours)?.operatingHours;
    const edges = [...sessions, ...reserved];
    if (!edges.length) return [];
    let open = Math.min(...edges.map((range) => range.start));
    let close = Math.max(...edges.map((range) => range.end));
    if (hours) {
      open = Math.min(open, new Date(`${key}T${hours.opensAt}:00+07:00`).getTime());
      close = Math.max(close, new Date(`${key}T${hours.closesAt}:00+07:00`).getTime());
    }
    open = Math.max(dayStart, open - ((open - dayStart) % HOUR));
    const selectionStart = parseWibDateTime(this.startAt()).getTime();
    const selectionEnd = parseWibDateTime(this.endAt()).getTime();
    const chips: TimeChip[] = [];
    for (let at = open; at < close; at += HOUR) {
      const end = Math.min(at + HOUR, close);
      const session = sessions.find((range) => range.start <= at && range.end >= end);
      const units =
        session && session.slot.capacitySegments?.length
          ? availableQuantity(session.slot, new Date(at), new Date(end))
          : null;
      const booked =
        reserved.some((range) => range.start < end && range.end > at) ||
        (units !== null && units < this.quantity());
      const state: TimeChipState =
        end <= now
          ? 'past'
          : booked
            ? 'booked'
            : at < now + 60_000
              ? 'past'
              : session
                ? 'available'
                : 'closed';
      chips.push({
        start: new Date(at),
        end: new Date(end),
        state,
        slotId: session?.slot.id || null,
        selected: at < selectionEnd && end > selectionStart,
        units,
      });
    }
    return chips;
  });
  readonly hourSummary = computed(() => {
    const chips = this.timeChips();
    return {
      free: chips.filter((chip) => chip.state === 'available').length,
      booked: chips.filter((chip) => chip.state === 'booked').length,
    };
  });

  timeChipLabel(chip: TimeChip): string {
    if (chip.selected && chip.state === 'available') return 'Dipilih';
    if (chip.units !== null && chip.state === 'available') return `Sisa ${chip.units} unit`;
    if (chip.units !== null && chip.state === 'booked') {
      return chip.units === 0 ? 'Penuh' : `Sisa ${chip.units} unit`;
    }
    const labels: Record<TimeChipState, string> = {
      available: 'Tersedia',
      booked: 'Dipesan',
      past: 'Lewat',
      closed: 'Tutup',
    };
    return labels[chip.state];
  }

  chooseTime(chip: TimeChip): void {
    if (chip.state !== 'available' || !chip.slotId) return;
    this.message.set('');
    const chips = this.timeChips();
    const start = parseWibDateTime(this.startAt()).getTime();
    // A date click pre-selects the first open hour; a later hour click starts a new selection
    // there instead of stretching that automatic one.
    const anchor = this.boardAnchor() === start ? start : null;
    const anchorIndex =
      anchor === null ? -1 : chips.findIndex((item) => item.start.getTime() === anchor);
    const index = chips.indexOf(chip);
    // A later hour extends the current selection when every hour in between is free in the
    // same availability period; any other hour starts a new selection.
    const extendable =
      anchorIndex >= 0 &&
      index > anchorIndex &&
      chips
        .slice(anchorIndex, index + 1)
        .every((item) => item.state === 'available' && item.slotId === chip.slotId);
    const from = extendable ? chips[anchorIndex].start : chip.start;
    this.boardAnchor.set(from.getTime());
    if (index > anchorIndex && anchorIndex >= 0 && !extendable) {
      this.message.set(
        this.pooled()
          ? 'Jam di antaranya tidak punya cukup unit atau tutup, jadi pilihan dimulai ulang.'
          : 'Jam di antaranya sudah dipesan atau tutup, jadi pilihan dimulai ulang.',
      );
    }
    this.rangeSelected.emit({
      slotId: chip.slotId,
      startAt: toDatetimeLocalValue(from),
      endAt: toDatetimeLocalValue(chip.end),
    });
  }

  constructor() {
    effect(() => {
      const selected = parseWibDateTime(
        this.mode() === 'end' ? this.endAt() || this.startAt() : this.startAt(),
      );
      const first = this.slots()[0];
      if (!first && !Number.isFinite(selected.getTime())) return;
      const start = Number.isFinite(selected.getTime())
        ? selected
        : new Date(Math.max(Date.now(), new Date(first!.startAt).getTime()));
      this.month.set(new Date(toDatetimeLocalValue(start).slice(0, 7) + '-01T00:00:00Z'));
    });
  }

  moveMonth(delta: number): void {
    const value = this.month();
    this.month.set(new Date(Date.UTC(value.getUTCFullYear(), value.getUTCMonth() + delta, 1)));
  }

  focusDate(mode: 'start' | 'end'): void {
    this.mode.set(mode);
    const button = this.element.nativeElement.querySelector<HTMLButtonElement>(
      mode === 'end' && !this.sessionOnly()
        ? '.date-mode button:last-child'
        : '.date-mode button:first-child',
    );
    button?.focus({ preventScroll: true });
    this.element.nativeElement.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' });
  }

  choose(date: Date): void {
    this.message.set('');
    this.boardAnchor.set(null);
    const start = parseWibDateTime(this.startAt());
    if (!this.sessionOnly() && this.mode() === 'end' && Number.isFinite(start.getTime())) {
      const range = this.endRangeForDate(date);
      if (range) {
        this.rangeSelected.emit(range);
        this.mode.set('start');
        return;
      }
      this.message.set(
        'Rentang ini tidak tersedia. Pilih tanggal selesai di dalam ketersediaan yang sama.',
      );
      return;
    }
    const preferred = this.slots().find(
      (item) =>
        item.status === 'AVAILABLE' &&
        start >= new Date(item.startAt) &&
        start < new Date(item.endAt),
    );
    const candidates = preferred
      ? [preferred, ...this.slots().filter((item) => item.id !== preferred.id)]
      : this.slots();
    const slot = candidates.find((item) => {
      const session = operatingSession(item, date);
      return Boolean(session && session.end.getTime() > Date.now());
    });
    if (!slot) return;
    const session = operatingSession(slot, date);
    if (!session) return;
    const step = 60 * 1000;
    const requested = Number.isFinite(start.getTime())
      ? parseWibDateTime(
          date.toISOString().slice(0, 10) + 'T' + toDatetimeLocalValue(start).slice(11, 16),
        )
      : null;
    const preferredStart =
      requested && requested >= session.start && requested < session.end
        ? requested.getTime()
        : session.start.getTime();
    const from = new Date(
      Math.ceil(Math.max(preferredStart, session.start.getTime(), Date.now() + 60000) / step) *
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

  private endRangeForDate(date: Date): CalendarRange | null {
    const start = parseWibDateTime(this.startAt());
    if (!Number.isFinite(start.getTime()) || start.getTime() < this.now() + 60_000) return null;
    const dayStart = parseWibDateTime(date.toISOString().slice(0, 10) + 'T00:00');
    const dayEnd = new Date(dayStart.getTime() + 86400000);
    const preferred = parseWibDateTime(this.endAt() || this.startAt());
    const preferredTime = parseWibDateTime(
      date.toISOString().slice(0, 10) + 'T' + toDatetimeLocalValue(preferred).slice(11, 16),
    );
    for (const slot of this.slots()) {
      if (slot.status !== 'AVAILABLE' || start < new Date(slot.startAt)) continue;
      const first =
        Math.ceil(Math.max(dayStart.getTime(), start.getTime() + 60_000) / 60_000) * 60_000;
      const last =
        Math.floor(Math.min(dayEnd.getTime() - 60_000, Date.parse(slot.endAt)) / 60_000) * 60_000;
      if (first > last) continue;
      const end = new Date(Math.min(last, Math.max(first, preferredTime.getTime())));
      if (!operatingRangeAllowed(slot, start, end)) continue;
      const freeUnits = availableQuantity(slot, start, end);
      if (freeUnits !== null && freeUnits < this.quantity()) continue;
      return { slotId: slot.id, startAt: this.startAt(), endAt: toDatetimeLocalValue(end) };
    }
    return null;
  }
}
