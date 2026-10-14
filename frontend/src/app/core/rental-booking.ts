import { Availability, RentalDurationUnit } from './models';
import { operatingRangeAllowed } from './operating-hours';

const DURATION_UNIT_MILLISECONDS: Record<Exclude<RentalDurationUnit, 'booking'>, number> = {
  hour: 60 * 60 * 1000,
  day: 24 * 60 * 60 * 1000,
  night: 24 * 60 * 60 * 1000,
  week: 7 * 24 * 60 * 60 * 1000,
};

export type RentalBookingEstimateError =
  | 'INVALID_RANGE'
  | 'OUTSIDE_AVAILABILITY'
  | 'OUTSIDE_OPERATING_HOURS'
  | 'INVALID_PRICE'
  | 'UNSUPPORTED_DURATION_UNIT';

export interface RentalBookingEstimate {
  startAt: string;
  endAt: string;
  unitPriceAmount: number;
  durationUnit: RentalDurationUnit;
  billableUnits: number;
  totalPriceAmount: number;
}

export interface RentalBookingEstimateResult {
  estimate: RentalBookingEstimate | null;
  error: RentalBookingEstimateError | null;
}

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

function parseDate(value: string | Date): Date | null {
  const date = value instanceof Date ? new Date(value) : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

export function normalizeRentalDurationUnit(value?: string | null): RentalDurationUnit | null {
  const normalized = value?.trim().toLowerCase();

  if (
    normalized === 'hour' ||
    normalized === 'day' ||
    normalized === 'night' ||
    normalized === 'week' ||
    normalized === 'booking'
  ) {
    return normalized;
  }

  return null;
}

export function rentalDurationUnitLabel(value?: string | null): string {
  const labels: Record<RentalDurationUnit, string> = {
    hour: 'jam',
    day: 'hari',
    night: 'malam',
    week: 'minggu',
    booking: 'booking',
  };

  return labels[normalizeRentalDurationUnit(value) || 'booking'];
}

export function rentalDurationUnitMilliseconds(value?: string | null): number | null {
  const durationUnit = normalizeRentalDurationUnit(value);
  return durationUnit && durationUnit !== 'booking'
    ? DURATION_UNIT_MILLISECONDS[durationUnit]
    : null;
}

export function calculateRentalBillableUnits(
  startValue: string | Date,
  endValue: string | Date,
  configuredDurationUnit?: string | null,
): number | null {
  const startAt = parseDate(startValue);
  const endAt = parseDate(endValue);
  const unitMilliseconds = rentalDurationUnitMilliseconds(configuredDurationUnit);

  if (!startAt || !endAt || startAt >= endAt || !unitMilliseconds) return null;
  return Math.ceil((endAt.getTime() - startAt.getTime()) / unitMilliseconds);
}

export function toDatetimeLocalValue(value: string | Date): string {
  const date = parseDate(value);
  if (!date) return '';

  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(
    date.getHours(),
  )}:${pad(date.getMinutes())}`;
}

export function calculateRentalBookingEstimate(
  availability: Availability,
  startValue: string | Date,
  endValue: string | Date,
  configuredDurationUnit?: string | null,
  allowLegacyPackage = false,
): RentalBookingEstimateResult {
  const startAt = parseDate(startValue);
  const endAt = parseDate(endValue);
  const sourceStartAt = parseDate(availability.startAt);
  const sourceEndAt = parseDate(availability.endAt);

  if (!startAt || !endAt || !sourceStartAt || !sourceEndAt || startAt >= endAt) {
    return { estimate: null, error: 'INVALID_RANGE' };
  }

  if (startAt < sourceStartAt || endAt > sourceEndAt) {
    return { estimate: null, error: 'OUTSIDE_AVAILABILITY' };
  }

  const unitPriceAmount = Number(availability.priceAmount);
  if (!operatingRangeAllowed(availability, startAt, endAt)) {
    return { estimate: null, error: 'OUTSIDE_OPERATING_HOURS' };
  }
  if (!Number.isFinite(unitPriceAmount) || unitPriceAmount <= 0) {
    return { estimate: null, error: 'INVALID_PRICE' };
  }

  const durationUnit = normalizeRentalDurationUnit(configuredDurationUnit);

  if (durationUnit && durationUnit !== 'booking') {
    const billableUnits = calculateRentalBillableUnits(startAt, endAt, durationUnit);

    if (!billableUnits) {
      return { estimate: null, error: 'UNSUPPORTED_DURATION_UNIT' };
    }

    return {
      estimate: {
        startAt: startAt.toISOString(),
        endAt: endAt.toISOString(),
        unitPriceAmount,
        durationUnit,
        billableUnits,
        totalPriceAmount: unitPriceAmount * billableUnits,
      },
      error: null,
    };
  }

  const usesFullWindow =
    startAt.getTime() === sourceStartAt.getTime() && endAt.getTime() === sourceEndAt.getTime();

  if (allowLegacyPackage && usesFullWindow) {
    return {
      estimate: {
        startAt: startAt.toISOString(),
        endAt: endAt.toISOString(),
        unitPriceAmount,
        durationUnit: 'booking',
        billableUnits: 1,
        totalPriceAmount: unitPriceAmount,
      },
      error: null,
    };
  }

  return { estimate: null, error: 'UNSUPPORTED_DURATION_UNIT' };
}
