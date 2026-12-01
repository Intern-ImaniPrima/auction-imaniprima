import { Availability } from './models';

/** Pool size of a listing or calendar row; single-resource listings count as one unit. */
export function poolSize(value: { totalQuantity?: number | null } | null | undefined): number {
  const size = Number(value?.totalQuantity ?? 1);
  return Number.isInteger(size) && size > 0 ? size : 1;
}

/**
 * Units still free for the whole [start, end) interval inside a source window. Multi-unit
 * windows carry capacitySegments; the lowest segment overlapping the interval is the limit.
 * Single-unit windows are exclusive, so an AVAILABLE row means one free unit.
 */
export function availableQuantity(
  slot: Availability | null | undefined,
  start: Date | string | null | undefined,
  end: Date | string | null | undefined,
): number {
  if (!slot || slot.status !== 'AVAILABLE') return 0;
  const from = new Date(start ?? slot.startAt).getTime();
  const until = new Date(end ?? slot.endAt).getTime();
  if (
    !Number.isFinite(from) ||
    !Number.isFinite(until) ||
    until <= from ||
    from < Date.parse(slot.startAt) ||
    until > Date.parse(slot.endAt)
  )
    return 0;
  const segments = slot.inventorySegments ?? slot.capacitySegments;
  if (!segments?.length) return poolSize(slot);
  const occupiedFrom = slot.inventorySegments
    ? from - (slot.bufferBeforeMinutes || 0) * 60_000
    : from;
  const occupiedUntil = slot.inventorySegments
    ? until + (slot.bufferAfterMinutes || 0) * 60_000
    : until;
  const overlapping = segments
    .filter(
      (segment) =>
        Date.parse(segment.startAt) < occupiedUntil && Date.parse(segment.endAt) > occupiedFrom,
    )
    .sort((a, b) => Date.parse(a.startAt) - Date.parse(b.startAt));
  let coveredUntil = occupiedFrom;
  for (const segment of overlapping) {
    if (Date.parse(segment.startAt) > coveredUntil || !Number.isFinite(segment.availableQuantity))
      return 0;
    coveredUntil = Math.max(coveredUntil, Date.parse(segment.endAt));
  }
  if (!overlapping.length || coveredUntil < occupiedUntil) return 0;
  return Math.max(0, Math.min(...overlapping.map((segment) => segment.availableQuantity)));
}

/** Whether any reservation is a pooled unit commitment rather than an exclusive block. */
export function isPooledReservation(slot: Availability): boolean {
  return slot.status === 'RESERVED' && Boolean(slot.pooledReservation);
}

/** Label for a quantity, e.g. "6 unit" or "6-7 unit". */
export function quantityRangeLabel(minimum?: number | null, maximum?: number | null): string {
  const low = minimum && minimum > 0 ? minimum : 1;
  return maximum && maximum > low ? `${low}-${maximum} unit` : `${low} unit`;
}
