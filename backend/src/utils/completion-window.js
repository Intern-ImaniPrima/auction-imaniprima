const HttpError = require('./http-error');

function normalizeScheduledEnd(value) {
  if (!value) {
    return null;
  }

  const endAt = value instanceof Date ? value : new Date(value);
  return Number.isNaN(endAt.getTime()) ? null : endAt;
}

function assertCompletionWindow({
  allowEarlyCompletion = false,
  scheduledStartAt,
  scheduledEndAt,
  now = new Date(),
  subject = 'Order'
}) {
  // Admin may close an order early once the service has started, never before: an order that
  // has not begun cannot have been fulfilled.
  if (allowEarlyCompletion) {
    const startAt = normalizeScheduledEnd(scheduledStartAt);
    if (startAt && now.getTime() < startAt.getTime()) {
      throw new HttpError(409, 'Pesanan belum dimulai sehingga belum dapat ditandai selesai.', {
        field: 'bookingStartAt',
        completionAllowedAt: startAt.toISOString()
      });
    }
    return;
  }

  const endAt = normalizeScheduledEnd(scheduledEndAt);
  if (!endAt || now.getTime() >= endAt.getTime()) {
    return;
  }

  throw new HttpError(409, `${subject} cannot be completed before the scheduled end time`, {
    field: 'bookingEndAt',
    completionAllowedAt: endAt.toISOString()
  });
}

module.exports = {
  assertCompletionWindow,
  normalizeScheduledEnd
};
