const env = require('../config/env');
const { errorResponse } = require('../utils/api-response');

function errorMiddleware(err, req, res, next) {
  const statusCode = err.statusCode || 500;
  const message = statusCode === 500 ? 'Internal server error' : err.message;

  if (env.nodeEnv !== 'test') {
    console.error(err);
  }

  return errorResponse(res, {
    statusCode,
    message,
    errors: env.nodeEnv === 'development' ? err.errors || null : null
  });
}

module.exports = errorMiddleware;
