const request = require('supertest');
const app = require('../../app');
const env = require('../../config/env');

describe('HTTP security boundaries', () => {
  it('reflects only the configured origin and disables API caching', async () => {
    const origin = new URL(env.frontendBaseUrl).origin;
    const response = await request(app).get('/api/v1/not-a-route').set('Origin', origin);
    expect(response.status).toBe(404);
    expect(response.headers['access-control-allow-origin']).toBe(origin);
    expect(response.headers.vary).toContain('Origin');
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.headers['x-content-type-options']).toBe('nosniff');
  });
  it('rejects hostile browser origins before auth/business logic', async () => {
    const response = await request(app)
      .post('/api/v1/auth/login')
      .set('Origin', 'https://attacker.test')
      .send({ email: 'test@example.com', password: 'password123' });
    expect(response.status).toBe(403);
    expect(response.headers['access-control-allow-origin']).toBeUndefined();
  });
  it('does not reflect arbitrary preflight origins', async () => {
    const response = await request(app)
      .options('/api/v1/auth/login')
      .set('Origin', 'null')
      .set('Access-Control-Request-Method', 'POST');
    expect(response.status).toBe(403);
    expect(response.headers['access-control-allow-origin']).toBeUndefined();
  });
  it('rejects malformed JSON without reflecting submitted secrets', async () => {
    const response = await request(app)
      .post('/api/v1/auth/login')
      .set('Content-Type', 'application/json')
      .send('{"password":"sensitive-value"');
    expect(response.status).toBe(400);
    expect(JSON.stringify(response.body)).not.toContain('sensitive-value');
  });
});
