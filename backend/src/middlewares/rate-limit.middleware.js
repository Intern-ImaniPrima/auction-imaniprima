const { rateLimit } = require('express-rate-limit');

const env = require('../config/env');

function createRateLimiter({ windowMs, limit, message, skip }) {
  return rateLimit({
    windowMs,
    limit,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    skip,
    handler: (req, res, next, options) =>
      res.status(options.statusCode).json({
        success: false,
        message,
        requestId: req.id || null
      })
  });
}

const authRateLimiter = createRateLimiter({
  windowMs: env.authRateLimitWindowMs,
  limit: env.authRateLimitMax,
  message: 'Too many authentication requests. Please try again later.'
});

const mutationRateLimiter = createRateLimiter({
  windowMs: env.mutationRateLimitWindowMs,
  limit: env.mutationRateLimitMax,
  message: 'Too many write requests. Please try again later.',
  skip: (req) => !['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)
});

module.exports = {
  authRateLimiter,
  createRateLimiter,
  mutationRateLimiter
};
