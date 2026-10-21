const { Prisma } = require('@prisma/client');

const { BILLABLE_DURATION_MILLISECONDS, DURATION_UNITS } = require('../../constants/duration-units');
const HttpError = require('../../utils/http-error');
const { quantityOf } = require('../../utils/rental-quantity');
const { isMoney } = require('../../utils/money');

function isSameInstant(left, right) {
  return left.getTime() === right.getTime();
}

function resolveBookingRange(availability, payload) {
  const bookingStartAt = payload.startAt || availability.startAt;
  const bookingEndAt = payload.endAt || availability.endAt;

  if (
    ![bookingStartAt, bookingEndAt, availability.startAt, availability.endAt].every(
      (value) => value instanceof Date && Number.isFinite(value.getTime())
    )
  ) {
    throw new HttpError(400, 'Booking dates must be valid');
  }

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
  const quantity = quantityOf(payload.quantity);
  if (quantity > quantityOf(availability.asset.totalQuantity)) {
    throw new HttpError(409, 'Jumlah unit melebihi stok listing.');
  }
  if (!isMoney(availability.priceAmount)) {
    throw new HttpError(409, 'Availability price must be greater than zero before rental');
  }
  const unitPriceAmount = new Prisma.Decimal(availability.priceAmount);

  const configuredDurationUnit = availability.asset.category?.durationUnit?.trim().toLowerCase();
  const unitMilliseconds = BILLABLE_DURATION_MILLISECONDS[configuredDurationUnit];

  if (!unitMilliseconds) {
    const isFullRange =
      isSameInstant(bookingStartAt, availability.startAt) && isSameInstant(bookingEndAt, availability.endAt);

    if (!availability.asset.category && isFullRange) {
      const totalPriceAmount = unitPriceAmount.mul(quantity);
      if (!isMoney(totalPriceAmount)) {
        throw new HttpError(409, 'Total sewa melebihi batas nominal transaksi. Pilih jumlah lebih sedikit.');
      }
      return {
        bookingStartAt,
        bookingEndAt,
        unitPriceAmount,
        quantity,
        durationUnit: DURATION_UNITS.BOOKING,
        billableUnits: 1,
        totalPriceAmount
      };
    }

    throw new HttpError(409, 'Asset category must use hour, day, night, or week pricing');
  }

  const durationMilliseconds = bookingEndAt.getTime() - bookingStartAt.getTime();
  const billableUnits = Math.ceil(durationMilliseconds / unitMilliseconds);
  const totalPriceAmount = unitPriceAmount.mul(billableUnits).mul(quantity);
  if (!isMoney(totalPriceAmount)) {
    throw new HttpError(409, 'Total sewa melebihi batas nominal transaksi. Pilih durasi lebih pendek.');
  }

  return {
    bookingStartAt,
    bookingEndAt,
    unitPriceAmount,
    quantity,
    durationUnit: configuredDurationUnit,
    billableUnits,
    totalPriceAmount
  };
}

module.exports = {
  calculateRentalPricing,
  resolveBookingRange
};
