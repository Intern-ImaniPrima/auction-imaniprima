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
  scheduledEndAt,
  now = new Date(),
  subject = 'Order'
}) {
  if (allowEarlyCompletion) {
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
