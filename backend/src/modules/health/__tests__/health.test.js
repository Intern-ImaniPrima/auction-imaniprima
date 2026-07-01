const request = require('supertest');
const app = require('../../../app');

describe('Health endpoint', () => {
  it('returns service health status', async () => {
    const response = await request(app).get('/api/v1/health');

    expect(response.status).toBe(200);
    expect(response.body.success).toBe(true);
    expect(response.body.message).toBe('Service is healthy');
    expect(response.body.data.status).toBe('ok');
  });
});
