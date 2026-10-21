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
        retryAfterSeconds: Math.max(1, Number(res.getHeader('Retry-After')) || Math.ceil(windowMs / 1000)),
        requestId: req.id || null
      })
  });
}

function isSessionRecoveryRequest(req) {
  return req.method === 'POST' && /^\/(session|refresh)\/?$/.test(req.path);
}

const authRateLimiter = createRateLimiter({
  windowMs: env.authRateLimitWindowMs,
  limit: env.authRateLimitMax,
  message: 'Too many authentication requests. Please try again later.',
  skip: isSessionRecoveryRequest
});

const sessionRateLimiter = createRateLimiter({
  windowMs: env.mutationRateLimitWindowMs,
  limit: env.mutationRateLimitMax,
  message: 'Too many session recovery requests. Please try again later.',
  skip: (req) => !isSessionRecoveryRequest(req)
});

const mutationRateLimiter = createRateLimiter({
  windowMs: env.mutationRateLimitWindowMs,
  limit: env.mutationRateLimitMax,
  message: 'Too many write requests. Please try again later.',
  skip: (req) => !['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)
});

module.exports = {
  authRateLimiter,
  sessionRateLimiter,
  isSessionRecoveryRequest,
  createRateLimiter,
  mutationRateLimiter
};
