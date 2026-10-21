const { z } = require('zod');
const HttpError = require('../../utils/http-error');
const { periodRuns } = require('../../utils/quantity-periods');

const bufferMinutesSchema = z.number().int().min(0).max(10080);
function bufferPolicy(value) {
  return {
    bufferBeforeMinutes: bufferMinutesSchema.parse(value?.bufferBeforeMinutes ?? 0),
    bufferAfterMinutes: bufferMinutesSchema.parse(value?.bufferAfterMinutes ?? 0)
  };
}
function hasBuffer(value) {
  return Boolean(value?.bufferBeforeMinutes || value?.bufferAfterMinutes);
}
function bookingOccupancy(asset, startAt, endAt, requireFuture = true) {
  const policy = bufferPolicy(asset);
  const occupiedStartAt = new Date(+startAt - policy.bufferBeforeMinutes * 60000);
  const occupiedEndAt = new Date(+endAt + policy.bufferAfterMinutes * 60000);
  if (requireFuture && occupiedStartAt <= new Date()) {
    throw new HttpError(409, 'Jadwal terlalu dekat atau telah lewat untuk memenuhi waktu persiapan Seller.');
  }
  return { ...policy, occupiedStartAt, occupiedEndAt };
}
function occupancyEvent(row) {
  return { ...row, startAt: row.occupiedStartAt ?? row.startAt, endAt: row.occupiedEndAt ?? row.endAt };
}
function occupancyEvents(rows) {
  return rows.flatMap((row) =>
    row.quantityPeriods
      ? periodRuns(row.quantityPeriods, row.bufferBeforeMinutes || 0, row.bufferAfterMinutes || 0).map(
          (run) => ({ ...row, ...run })
        )
      : [occupancyEvent(row)]
  );
}
function serializeBuffer(value) {
  return hasBuffer(value)
    ? {
        ...bufferPolicy(value),
        ...(value.status !== 'AVAILABLE' && value.occupiedStartAt
          ? { occupiedStartAt: value.occupiedStartAt, occupiedEndAt: value.occupiedEndAt }
          : {}),
        ...(value.inventorySegments ? { inventorySegments: value.inventorySegments } : {})
      }
    : {};
}

module.exports = {
  bufferMinutesSchema,
  bufferPolicy,
  hasBuffer,
  bookingOccupancy,
  occupancyEvent,
  occupancyEvents,
  serializeBuffer
};
