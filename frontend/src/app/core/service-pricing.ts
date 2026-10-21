import {
  calculateRentalBillableUnits,
  normalizeRentalDurationUnit,
  rentalDurationUnitLabel,
} from './rental-booking';
import { MAX_MONEY_MINOR, moneyMinorUnits } from './money';

export function serviceDurationLabel(
  start?: string | number | null,
  end?: string | number | null,
): string {
  const milliseconds = new Date(end ?? '').getTime() - new Date(start ?? '').getTime();
  if (!Number.isFinite(milliseconds) || milliseconds <= 0) return 'Durasi belum tersedia';
  let remainder = milliseconds;
  const parts: string[] = [];
  for (const [size, label] of [
    [86400000, 'hari'],
    [3600000, 'jam'],
    [60000, 'menit'],
    [1000, 'detik'],
    [1, 'milidetik'],
  ] as const) {
    const count = Math.floor(remainder / size);
    if (count) parts.push(`${count} ${label}`);
    remainder %= size;
  }
  return parts.join(' ');
}

export function referenceSchedulePrice(
  rate: number | null | undefined,
  unit: string | null | undefined,
  start: string | number,
  end: string | number,
  quantity = 1,
) {
  const rateMinor = rate == null ? null : moneyMinorUnits(rate);
  if (rateMinor === null || rateMinor <= 0) return null;
  const normalized = normalizeRentalDurationUnit(unit);
  if (
    !normalized ||
    !Number.isFinite(new Date(start).getTime()) ||
    !Number.isFinite(new Date(end).getTime()) ||
    new Date(end) <= new Date(start)
  )
    return null;
  const units =
    normalized === 'booking'
      ? 1
      : calculateRentalBillableUnits(new Date(start), new Date(end), normalized);
  if (!units) return null;
  const totalMinor = rateMinor * units * quantity;
  if (!Number.isSafeInteger(totalMinor) || totalMinor > MAX_MONEY_MINOR) return null;
  const amount = totalMinor / 100;
  return {
    rate: Number(rate),
    units,
    unit: normalized,
    unitLabel: rentalDurationUnitLabel(unit),
    quantity,
    amount,
  };
}
