const logger = require('../utils/logger');

function requestLoggerMiddleware(req, res, next) {
  const startedAt = process.hrtime.bigint();

  res.on('finish', () => {
    const durationMs = Number(process.hrtime.bigint() - startedAt) / 1_000_000;
    const metadata = {
      requestId: req.id,
      method: req.method,
      path: req.originalUrl.split('?')[0],
      statusCode: res.statusCode,
      durationMs: Number(durationMs.toFixed(3)),
      contentLength: Number(res.getHeader('content-length')) || null,
      ipAddress: req.ip,
      userAgent: req.get('user-agent') || null,
      actorId: req.auth?.userId || null
    };

    if (res.statusCode >= 500) {
      logger.error('http_request_completed', metadata);
      return;
    }

    if (res.statusCode >= 400) {
      logger.warn('http_request_completed', metadata);
      return;
    }

    logger.info('http_request_completed', metadata);
  });

  return next();
}

module.exports = requestLoggerMiddleware;
