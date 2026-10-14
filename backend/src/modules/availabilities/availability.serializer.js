function decimalToNumber(value) {
  if (value === null || value === undefined) {
    return null;
  }

  return Number(value);
}

function serializeAvailability(availability) {
  return {
    id: availability.id,
    assetId: availability.assetId,
    status: availability.status,
    startAt: availability.startAt,
    endAt: availability.endAt,
    priceAmount: decimalToNumber(availability.priceAmount),
    currency: availability.currency,
    notes: availability.notes,
    operatingHours: availability.operatingHours || null,
    createdAt: availability.createdAt,
    updatedAt: availability.updatedAt
  };
}

module.exports = {
  serializeAvailability
};
