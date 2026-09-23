const { AVAILABILITY_STATUSES } = require('../../constants/assets');
const HttpError = require('../../utils/http-error');
const { isRetryableTransactionError } = require('../../utils/transaction-lock');

const AVAILABILITY_OVERLAP_CONSTRAINT = 'asset_availabilities_no_active_schedule_overlap';

function isSameInstant(left, right) {
  return left.getTime() === right.getTime();
}

function rethrowReservationError(error, conflictMessage) {
  if (error instanceof HttpError) {
    throw error;
  }

  if (error?.message?.includes(AVAILABILITY_OVERLAP_CONSTRAINT) || isRetryableTransactionError(error)) {
    throw new HttpError(409, conflictMessage);
  }

  throw error;
}

function assertRangeInsideAvailability(availability, startAt, endAt) {
  if (startAt >= endAt) {
    throw new HttpError(400, 'Booking end time must be after its start time');
  }

  if (startAt < availability.startAt || endAt > availability.endAt) {
    throw new HttpError(409, 'Requested schedule is no longer covered by this availability');
  }
}

function buildRemainderData(availability, startAt, endAt) {
  return {
    assetId: availability.assetId,
    status: AVAILABILITY_STATUSES.AVAILABLE,
    startAt,
    endAt,
    priceAmount: availability.priceAmount,
    currency: availability.currency,
    notes: availability.notes || null
  };
}

async function reserveAvailabilityRange(
  tx,
  availability,
  startAt,
  endAt,
  conflictMessage = 'Availability is no longer available'
) {
  assertRangeInsideAvailability(availability, startAt, endAt);

  try {
    const isFullRange =
      isSameInstant(startAt, availability.startAt) && isSameInstant(endAt, availability.endAt);
    const reservationData = {
      status: AVAILABILITY_STATUSES.RESERVED
    };

    if (!isFullRange) {
      reservationData.startAt = startAt;
      reservationData.endAt = endAt;
    }

    const reserved = await tx.assetAvailability.updateMany({
      where: {
        id: availability.id,
        status: AVAILABILITY_STATUSES.AVAILABLE,
        updatedAt: availability.updatedAt
      },
      data: reservationData
    });

    if (reserved.count !== 1) {
      throw new HttpError(409, conflictMessage);
    }

    if (availability.startAt < startAt) {
      await tx.assetAvailability.create({
        data: buildRemainderData(availability, availability.startAt, startAt)
      });
    }

    if (endAt < availability.endAt) {
      await tx.assetAvailability.create({
        data: buildRemainderData(availability, endAt, availability.endAt)
      });
    }

    return {
      ...availability,
      status: AVAILABILITY_STATUSES.RESERVED,
      startAt,
      endAt
    };
  } catch (error) {
    return rethrowReservationError(error, conflictMessage);
  }
}

module.exports = {
  reserveAvailabilityRange
};
