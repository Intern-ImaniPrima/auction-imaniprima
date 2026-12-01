const { serializeBuffer } = require('./booking-buffer');
const { serializePeriods } = require('../../utils/quantity-periods');

function decimalToNumber(value) {
  if (value === null || value === undefined) {
    return null;
  }

  return Number(value);
}

function serializeAvailability(availability, { includeNotes = true } = {}) {
  return {
    id: availability.id,
    assetId: availability.assetId,
    quantity: availability.quantity ?? 1,
    ...serializePeriods(availability),
    pooledReservation: availability.pooledReservation ?? false,
    ...(availability.capacitySegments ? { capacitySegments: availability.capacitySegments } : {}),
    ...serializeBuffer(availability),
    ...(availability.totalQuantity ? { totalQuantity: availability.totalQuantity } : {}),
    status: availability.status,
    startAt: availability.startAt,
    endAt: availability.endAt,
    priceAmount: decimalToNumber(availability.priceAmount),
    currency: availability.currency,
    notes: includeNotes ? availability.notes : null,
    operatingHours: availability.operatingHours || null,
    createdAt: availability.createdAt,
    updatedAt: availability.updatedAt
  };
}

module.exports = {
  serializeAvailability
};
