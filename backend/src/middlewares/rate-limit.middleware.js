const { rateLimit } = require('express-rate-limit');

const env = require('../config/env');
const publicErrorMessage = require('../utils/public-error-message');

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
        message: publicErrorMessage(message, options.statusCode),
        retryAfterSeconds: Math.max(1, Number(res.getHeader('Retry-After')) || Math.ceil(windowMs / 1000)),
        requestId: req.id || null
      })
  });
}

function isSessionRecoveryRequest(req) {
  return req.method === 'POST' && /^\/(session|refresh)\/?$/.test(req.path);
}

function isCredentialMutation(req) {
  return req.method === 'POST' && !isSessionRecoveryRequest(req) && !/^\/logout\/?$/.test(req.path);
}

const authRateLimiter = createRateLimiter({
  windowMs: env.authRateLimitWindowMs,
  limit: env.authRateLimitMax,
  message: 'Too many authentication requests. Please try again later.',
  skip: (req) => !isCredentialMutation(req)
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

const regionRateLimiter = createRateLimiter({
  windowMs: 60_000,
  limit: 60,
  message: 'Terlalu banyak permintaan daftar wilayah. Tunggu sebentar lalu coba lagi.',
  skip: () => !env.rateLimitEnabled || env.nodeEnv === 'test'
});

const healthReadinessRateLimiter = createRateLimiter({
  windowMs: 60_000,
  limit: 30,
  message: 'Terlalu banyak pemeriksaan kesiapan layanan. Coba lagi sebentar.',
  skip: () => !env.rateLimitEnabled || env.nodeEnv === 'test'
});

module.exports = {
  authRateLimiter,
  sessionRateLimiter,
  isSessionRecoveryRequest,
  isCredentialMutation,
  createRateLimiter,
  healthReadinessRateLimiter,
  mutationRateLimiter,
  regionRateLimiter
};
