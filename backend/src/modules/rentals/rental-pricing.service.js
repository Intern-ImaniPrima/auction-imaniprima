const { Prisma } = require('@prisma/client');

const { BILLABLE_DURATION_MILLISECONDS, DURATION_UNITS } = require('../../constants/duration-units');
const HttpError = require('../../utils/http-error');

function isSameInstant(left, right) {
  return left.getTime() === right.getTime();
}

function resolveBookingRange(availability, payload) {
  const bookingStartAt = payload.startAt || availability.startAt;
  const bookingEndAt = payload.endAt || availability.endAt;

  if (bookingStartAt >= bookingEndAt) {
    throw new HttpError(400, 'Booking end time must be after its start time');
  }

  if (bookingStartAt < availability.startAt || bookingEndAt > availability.endAt) {
    throw new HttpError(409, 'Requested schedule is no longer covered by this availability');
  }

  return {
    bookingStartAt,
    bookingEndAt
  };
}

function calculateRentalPricing(availability, payload) {
  const { bookingStartAt, bookingEndAt } = resolveBookingRange(availability, payload);
  const unitPriceAmount = new Prisma.Decimal(availability.priceAmount);

  if (!unitPriceAmount.isPositive()) {
    throw new HttpError(409, 'Availability price must be greater than zero before rental');
  }

  const configuredDurationUnit = availability.asset.category?.durationUnit?.trim().toLowerCase();
  const unitMilliseconds = BILLABLE_DURATION_MILLISECONDS[configuredDurationUnit];

  if (!unitMilliseconds) {
    const isFullRange =
      isSameInstant(bookingStartAt, availability.startAt) && isSameInstant(bookingEndAt, availability.endAt);

    if (!availability.asset.category && isFullRange) {
      return {
        bookingStartAt,
        bookingEndAt,
        unitPriceAmount,
        durationUnit: DURATION_UNITS.BOOKING,
        billableUnits: 1,
        totalPriceAmount: unitPriceAmount
      };
    }

    throw new HttpError(409, 'Asset category must use hour, day, night, or week pricing');
  }

  const durationMilliseconds = bookingEndAt.getTime() - bookingStartAt.getTime();
  const billableUnits = Math.ceil(durationMilliseconds / unitMilliseconds);

  return {
    bookingStartAt,
    bookingEndAt,
    unitPriceAmount,
    durationUnit: configuredDurationUnit,
    billableUnits,
    totalPriceAmount: unitPriceAmount.mul(billableUnits)
  };
}

module.exports = {
  calculateRentalPricing,
  resolveBookingRange
};
