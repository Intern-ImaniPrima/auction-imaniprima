const request = require('supertest');
const app = require('../app');

describe('Not found handler', () => {
  it('returns a standard 404 response for unknown routes', async () => {
    const response = await request(app).get('/api/v1/unknown');

    expect(response.status).toBe(404);
    expect(response.body.success).toBe(false);
    expect(response.body.message).toContain('Halaman atau data yang Anda cari tidak ditemukan.');
  });
});
