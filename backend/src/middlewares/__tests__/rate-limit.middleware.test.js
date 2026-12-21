const express = require('express');
const request = require('supertest');

const { createRateLimiter } = require('../rate-limit.middleware');
const { requestContextMiddleware } = require('../request-context.middleware');

describe('Rate limit middleware', () => {
  it('returns the standard API error shape after the configured limit', async () => {
    const app = express();
    app.set('trust proxy', 0);
    app.use(requestContextMiddleware);
    app.use(
      createRateLimiter({
        windowMs: 60_000,
        limit: 1,
        message: 'Test rate limit reached'
      })
    );
    app.post('/mutation', (req, res) => res.status(204).end());

    const firstResponse = await request(app).post('/mutation');
    const limitedResponse = await request(app).post('/mutation');

    expect(firstResponse.status).toBe(204);
    expect(limitedResponse.status).toBe(429);
    expect(limitedResponse.body).toEqual({
      success: false,
      message: 'Test rate limit reached',
      retryAfterSeconds: expect.any(Number),
      requestId: limitedResponse.headers['x-request-id']
    });
    expect(limitedResponse.headers['retry-after']).toBeDefined();
    expect(limitedResponse.headers.ratelimit).toBeDefined();
  });
  it('uses a separate bounded budget for session recovery without bypassing login limits', async () => {
    let limiters;
    jest.isolateModules(() => {
      const env = require('../../config/env');
      env.authRateLimitMax = 1;
      env.mutationRateLimitMax = 2;
      limiters = require('../rate-limit.middleware');
    });
    const app = express();
    app.use('/auth', limiters.authRateLimiter, limiters.sessionRateLimiter);
    app.post('/auth/:action', (req, res) => res.status(204).end());
    await request(app).post('/auth/login').expect(204);
    await request(app).post('/auth/session').expect(204);
    await request(app).post('/auth/refresh').expect(204);
    await request(app).post('/auth/session').expect(429);
    await request(app).post('/auth/login').expect(429);
    await request(app).post('/auth/register').expect(429);
  });
  it('counts PUT mutations while allowing read requests', async () => {
    let limiter;
    jest.isolateModules(() => {
      require('../../config/env').mutationRateLimitMax = 1;
      limiter = require('../rate-limit.middleware').mutationRateLimiter;
    });
    const app = express();
    app.use(limiter);
    app.all('/mutation', (req, res) => res.status(204).end());
    await request(app).get('/mutation').expect(204);
    await request(app).put('/mutation').expect(204);
    await request(app).put('/mutation').expect(429);
    await request(app).get('/mutation').expect(204);
  });
  it('does not spend credential attempts on MFA reads or logout, even after login is limited', async () => {
    let limiter;
    jest.isolateModules(() => {
      require('../../config/env').authRateLimitMax = 1;
      limiter = require('../rate-limit.middleware').authRateLimiter;
    });
    const app = express();
    app.use('/auth', limiter);
    app.all('/auth/:action', (req, res) => res.status(204).end());
    await request(app).get('/auth/mfa').expect(204);
    await request(app).post('/auth/logout').expect(204);
    await request(app).post('/auth/login').expect(204);
    await request(app).post('/auth/login').expect(429);
    await request(app).get('/auth/mfa').expect(204);
    await request(app).post('/auth/logout').expect(204);
    await request(app).post('/auth/register').expect(429);
  });
});
