const env = require('../config/env');
const { errorResponse } = require('../utils/api-response');
const logger = require('../utils/logger');

function resolveMessage(err, statusCode) {
  if (statusCode === 500) {
    return 'Internal server error';
  }

  if (err.type === 'entity.parse.failed') {
    return 'Invalid JSON payload';
  }

  if (err.type === 'entity.too.large') {
    return 'Request payload is too large';
  }

  return err.message;
}

function errorMiddleware(err, req, res, _next) {
  const statusCode = err.statusCode || err.status || 500;
  const message = resolveMessage(err, statusCode);

  if (env.nodeEnv !== 'test' && statusCode >= 500) {
    logger.error('http_request_failed', {
      requestId: req.id || null,
      method: req.method,
      path: req.originalUrl.split('?')[0],
      error: logger.serializeError(err)
    });
  }

  return errorResponse(res, {
    statusCode,
    message,
    errors: env.nodeEnv === 'development' ? err.errors || null : null,
    requestId: req.id || null
  });
}

module.exports = errorMiddleware;
