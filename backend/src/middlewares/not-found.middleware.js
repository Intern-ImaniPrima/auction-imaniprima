const HttpError = require('../utils/http-error');

function notFoundMiddleware(req, res, next) {
  next(new HttpError(404, `Route ${req.method} ${req.originalUrl} not found`));
}

module.exports = notFoundMiddleware;
