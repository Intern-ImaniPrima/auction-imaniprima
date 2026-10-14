import { Availability, OperatingHours } from './models';

const dateFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Jakarta',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

export function operatingDateKey(date: Date): string {
  const parts = Object.fromEntries(
    dateFormatter.formatToParts(date).map((part) => [part.type, part.value]),
  );
  return `${parts['year']}-${parts['month']}-${parts['day']}`;
}

export function validOperatingHours(value: OperatingHours | null): boolean {
  if (!value) return true;
  const clock = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
  return (
    value.timeZone === 'Asia/Jakarta' &&
    value.daysOfWeek.length > 0 &&
    new Set(value.daysOfWeek).size === value.daysOfWeek.length &&
    value.daysOfWeek.every((day) => Number.isInteger(day) && day >= 1 && day <= 7) &&
    clock.test(value.opensAt) &&
    clock.test(value.closesAt) &&
    value.opensAt < value.closesAt
  );
}

export function operatingSession(
  slot: Availability,
  date: Date,
): { start: Date; end: Date } | null {
  if (slot.status !== 'AVAILABLE') return null;
  const hours = slot.operatingHours;
  const key = operatingDateKey(date);
  const dayStart = new Date(`${key}T00:00:00+07:00`);
  const weekday = new Date(`${key}T00:00:00Z`).getUTCDay() || 7;
  if (hours && (!validOperatingHours(hours) || !hours.daysOfWeek.includes(weekday))) return null;
  const start = Math.max(
    new Date(slot.startAt).getTime(),
    hours ? new Date(`${key}T${hours.opensAt}:00+07:00`).getTime() : dayStart.getTime(),
  );
  const end = Math.min(
    new Date(slot.endAt).getTime(),
    hours ? new Date(`${key}T${hours.closesAt}:00+07:00`).getTime() : dayStart.getTime() + 86400000,
  );
  return start < end ? { start: new Date(start), end: new Date(end) } : null;
}

export function nextOperatingSession(
  slot: Availability,
  after: Date,
): { start: Date; end: Date } | null {
  if (slot.status !== 'AVAILABLE') return null;
  const earliest = Math.max(new Date(slot.startAt).getTime(), after.getTime());
  if (!slot.operatingHours) {
    const end = new Date(slot.endAt);
    return earliest < end.getTime() ? { start: new Date(earliest), end } : null;
  }
  for (let day = 0; day < 8; day++) {
    const session = operatingSession(slot, new Date(earliest + day * 86400000));
    if (session && session.end.getTime() > earliest) {
      return { start: new Date(Math.max(earliest, session.start.getTime())), end: session.end };
    }
  }
  return null;
}

export function operatingRangeAllowed(slot: Availability, start: Date, end: Date): boolean {
  if (!slot.operatingHours) return true;
  const session = operatingSession(slot, start);
  return Boolean(session && start >= session.start && end <= session.end && end > start);
}

export function operatingHoursLabel(hours: OperatingHours): string {
  const names = ['Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab', 'Min'];
  return `${hours.daysOfWeek.map((day) => names[day - 1]).join(', ')} · ${hours.opensAt}–${hours.closesAt} WIB`;
}
