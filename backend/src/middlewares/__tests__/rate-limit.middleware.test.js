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
      requestId: limitedResponse.headers['x-request-id']
    });
    expect(limitedResponse.headers['retry-after']).toBeDefined();
    expect(limitedResponse.headers.ratelimit).toBeDefined();
  });
});
