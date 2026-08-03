const { z } = require('zod');

const { IDEMPOTENCY_HEADERS } = require('../constants/idempotency');
const HttpError = require('../utils/http-error');

const idempotencyKeySchema = z
  .string()
  .trim()
  .min(8)
  .max(128)
  .regex(/^[A-Za-z0-9][A-Za-z0-9._:-]*$/);

function requireIdempotencyKey(req, res, next) {
  const value = req.get(IDEMPOTENCY_HEADERS.KEY);

  if (!value) {
    return next(new HttpError(400, 'Idempotency-Key header is required'));
  }

  const result = idempotencyKeySchema.safeParse(value);

  if (!result.success) {
    return next(new HttpError(400, 'Invalid Idempotency-Key header'));
  }

  req.idempotencyKey = result.data;
  return next();
}

requireIdempotencyKey.contractIdempotencyRequired = true;

module.exports = {
  requireIdempotencyKey
};
