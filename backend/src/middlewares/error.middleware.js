const env = require('../config/env');
const { errorResponse } = require('../utils/api-response');
const logger = require('../utils/logger');
const publicErrorMessage = require('../utils/public-error-message');
const { isRetryableTransactionError } = require('../utils/transaction-lock');

const CONTENTION_MESSAGE = 'Data sedang diproses permintaan lain. Muat ulang lalu coba kembali.';

function resolveMessage(err, statusCode) {
  if (statusCode === 500) {
    return 'Terjadi gangguan pada sistem. Coba lagi sebentar.';
  }

  if (err.type === 'entity.parse.failed') {
    return 'Format data tidak valid. Muat ulang halaman lalu coba lagi.';
  }

  if (err.type === 'entity.too.large') {
    return 'Data yang dikirim terlalu besar. Kurangi ukuran file atau isian.';
  }

  return publicErrorMessage(err.message, statusCode);
}

function errorMiddleware(err, req, res, _next) {
  // A deadlock or lock timeout the service did not translate rolled its transaction back whole:
  // the request is safe to repeat, so answer 409 instead of a 500.
  const contention = !err.statusCode && !err.status && isRetryableTransactionError(err);
  const statusCode = contention ? 409 : err.statusCode || err.status || 500;
  const message = contention ? CONTENTION_MESSAGE : resolveMessage(err, statusCode);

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
    errors:
      statusCode < 500
        ? err.publicErrors || (env.nodeEnv === 'development' ? err.errors || null : null)
        : null,
    requestId: req.id || null
  });
}

module.exports = errorMiddleware;
