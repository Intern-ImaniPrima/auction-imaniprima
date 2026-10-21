const express = require('express');
const cors = require('cors');
const helmet = require('helmet');

const env = require('./config/env');
const { createOriginPolicy } = require('./config/security-policy');
const { API_PREFIX, routeMounts } = require('./contracts/route-mounts');
const auditMiddleware = require('./middlewares/audit.middleware');
const notFoundMiddleware = require('./middlewares/not-found.middleware');
const errorMiddleware = require('./middlewares/error.middleware');
const { listingMediaDelivery } = require('./middlewares/listing-media-delivery.middleware');
const {
  authRateLimiter,
  sessionRateLimiter,
  mutationRateLimiter
} = require('./middlewares/rate-limit.middleware');
const { requestContextMiddleware } = require('./middlewares/request-context.middleware');
const requestLoggerMiddleware = require('./middlewares/request-logger.middleware');

const app = express();

app.set('trust proxy', env.trustProxyHops);
app.use(requestContextMiddleware);
app.use(helmet());
app.use('/api/', (req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});
app.use(
  cors({
    origin: createOriginPolicy(env).corsOrigin,
    credentials: true,
    exposedHeaders: ['Idempotency-Replayed', 'X-Request-Id', 'Retry-After']
  })
);

if (env.nodeEnv !== 'test') {
  app.use(requestLoggerMiddleware);
}

if (env.rateLimitEnabled && env.nodeEnv !== 'test') {
  app.use(mutationRateLimiter);
  app.use('/api/v1/auth', authRateLimiter);
  app.use('/api/v1/auth', sessionRateLimiter);
}

app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.get('/uploads/listings/*', listingMediaDelivery);
app.use(auditMiddleware);

for (const { basePath, router } of routeMounts) {
  app.use(`${API_PREFIX}${basePath}`, router);
}

app.use(notFoundMiddleware);
app.use(errorMiddleware);

module.exports = app;
