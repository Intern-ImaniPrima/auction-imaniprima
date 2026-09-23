import type { Availability, RentalDurationUnit } from './models';
import { calculateRentalBillableUnits, normalizeRentalDurationUnit } from './rental-booking';

export type SellerAvailabilityDraftStatus = 'AVAILABLE' | 'BLOCKED';
export type SellerAvailabilityPlanError =
  | 'INVALID_RANGE'
  | 'START_NOT_FUTURE'
  | 'OVERLAPPING_SCHEDULE'
  | 'INVALID_PRICE'
  | 'UNSUPPORTED_DURATION_UNIT';

export interface SellerAvailabilityPlan {
  startAt: string;
  endAt: string;
  durationHours: number;
  durationUnit: RentalDurationUnit | null;
  billableUnits: number | null;
  unitPriceAmount: number | null;
  estimatedTotalAmount: number | null;
}

export interface SellerAvailabilityPlanResult {
  plan: SellerAvailabilityPlan | null;
  error: SellerAvailabilityPlanError | null;
  conflictingAvailability: Availability | null;
}

export interface SellerAvailabilityPlanInput {
  startAt: string | Date;
  endAt: string | Date;
  priceAmount: number | null | undefined;
  durationUnit?: string | null;
  status: SellerAvailabilityDraftStatus;
  existingAvailabilities?: Availability[];
  editingAvailabilityId?: string | null;
  requireFutureStart?: boolean;
  now?: Date;
}

const OVERLAPPING_STATUSES = new Set<Availability['status']>(['AVAILABLE', 'RESERVED', 'BLOCKED']);

function parseDate(value: string | Date): Date | null {
  const date = value instanceof Date ? new Date(value) : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

export function planSellerAvailability(
  input: SellerAvailabilityPlanInput,
): SellerAvailabilityPlanResult {
  const startAt = parseDate(input.startAt);
  const endAt = parseDate(input.endAt);

  if (!startAt || !endAt || startAt >= endAt) {
    return { plan: null, error: 'INVALID_RANGE', conflictingAvailability: null };
  }

  const normalizedDurationUnit = normalizeRentalDurationUnit(input.durationUnit);
  const durationHours = (endAt.getTime() - startAt.getTime()) / 3_600_000;
  const billableUnits = calculateRentalBillableUnits(startAt, endAt, normalizedDurationUnit);
  const normalizedPrice = Number(input.priceAmount);
  const unitPriceAmount = Number.isFinite(normalizedPrice) ? normalizedPrice : null;
  const plan: SellerAvailabilityPlan = {
    startAt: startAt.toISOString(),
    endAt: endAt.toISOString(),
    durationHours,
    durationUnit: normalizedDurationUnit,
    billableUnits,
    unitPriceAmount,
    estimatedTotalAmount:
      billableUnits && unitPriceAmount !== null && unitPriceAmount > 0
        ? billableUnits * unitPriceAmount
        : null,
  };

  if (input.requireFutureStart && startAt.getTime() <= (input.now || new Date()).getTime()) {
    return { plan, error: 'START_NOT_FUTURE', conflictingAvailability: null };
  }

  const conflict =
    input.existingAvailabilities?.find(
      (availability) =>
        availability.id !== input.editingAvailabilityId &&
        OVERLAPPING_STATUSES.has(availability.status) &&
        startAt.getTime() < new Date(availability.endAt).getTime() &&
        endAt.getTime() > new Date(availability.startAt).getTime(),
    ) || null;

  if (conflict) {
    return { plan, error: 'OVERLAPPING_SCHEDULE', conflictingAvailability: conflict };
  }

  if (input.status === 'AVAILABLE') {
    if (!normalizedDurationUnit || normalizedDurationUnit === 'booking' || !billableUnits) {
      return { plan, error: 'UNSUPPORTED_DURATION_UNIT', conflictingAvailability: null };
    }

    if (unitPriceAmount === null || unitPriceAmount <= 0) {
      return { plan, error: 'INVALID_PRICE', conflictingAvailability: null };
    }
  }

  return { plan, error: null, conflictingAvailability: null };
}
