const crypto = require('crypto');

const REQUEST_ID_HEADER = 'X-Request-Id';
const REQUEST_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$/;

function resolveRequestId(value) {
  if (typeof value === 'string' && REQUEST_ID_PATTERN.test(value.trim())) {
    return value.trim();
  }

  return crypto.randomUUID();
}

function requestContextMiddleware(req, res, next) {
  const requestId = resolveRequestId(req.get(REQUEST_ID_HEADER));
  req.id = requestId;
  res.set(REQUEST_ID_HEADER, requestId);
  return next();
}

module.exports = {
  REQUEST_ID_HEADER,
  requestContextMiddleware,
  resolveRequestId
};
