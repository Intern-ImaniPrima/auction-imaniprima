import type { Availability, RentalDurationUnit } from './models';
import { normalizeRentalDurationUnit } from './rental-booking';
import { parseWibDateTime } from './wib-date-time';
import { moneyMinorUnits } from './money';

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
  durationUnit: RentalDurationUnit | null;
  unitPriceAmount: number | null;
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
  const date =
    typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)
      ? parseWibDateTime(value)
      : new Date(value);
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
  const normalizedPrice = Number(input.priceAmount);
  const unitPriceAmount = Number.isFinite(normalizedPrice) ? normalizedPrice : null;
  const plan: SellerAvailabilityPlan = {
    startAt: startAt.toISOString(),
    endAt: endAt.toISOString(),
    durationUnit: normalizedDurationUnit,
    unitPriceAmount,
  };

  if (input.requireFutureStart && startAt.getTime() <= (input.now || new Date()).getTime()) {
    return { plan, error: 'START_NOT_FUTURE', conflictingAvailability: null };
  }

  const conflict =
    input.existingAvailabilities?.find(
      (availability) =>
        availability.id !== input.editingAvailabilityId &&
        !(
          input.status === 'BLOCKED' &&
          !input.editingAvailabilityId &&
          availability.status === 'AVAILABLE'
        ) &&
        OVERLAPPING_STATUSES.has(availability.status) &&
        startAt.getTime() < new Date(availability.endAt).getTime() &&
        endAt.getTime() > new Date(availability.startAt).getTime(),
    ) || null;

  if (conflict) {
    return { plan, error: 'OVERLAPPING_SCHEDULE', conflictingAvailability: conflict };
  }

  if (input.status === 'AVAILABLE') {
    if (!normalizedDurationUnit || normalizedDurationUnit === 'booking') {
      return { plan, error: 'UNSUPPORTED_DURATION_UNIT', conflictingAvailability: null };
    }

    if (
      unitPriceAmount === null ||
      unitPriceAmount <= 0 ||
      moneyMinorUnits(unitPriceAmount) === null
    ) {
      return { plan, error: 'INVALID_PRICE', conflictingAvailability: null };
    }
  }

  return { plan, error: null, conflictingAvailability: null };
}
