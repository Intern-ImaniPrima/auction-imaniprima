const request = require('supertest');

const app = require('../../../app');
const { API_ENDPOINTS, CONTRACT_VERSION } = require('../../../contracts/api-contract');

describe('API metadata routes', () => {
  it('publishes only upload limits, using the same values as backend validators', async () => {
    const env = require('../../../config/env');
    const response = await request(app).get('/api/v1/meta/upload-policy');
    expect(response.status).toBe(200);
    expect(response.body.data).toEqual({
      verification: { maxSizeBytes: env.verificationMaxUploadSizeBytes },
      evidence: {
        maxSizeBytes: env.fulfillmentEvidenceMaxUploadSizeBytes,
        maxFiles: env.fulfillmentEvidenceMaxFiles
      },
      listing: { maxSizeBytes: env.listingMediaMaxUploadSizeBytes, maxFiles: env.listingMediaMaxFiles }
    });
  });
  it('requires authentication for the account booking policy', async () => {
    expect((await request(app).get('/api/v1/meta/booking-policy')).status).toBe(401);
  });
  it('exposes non-secret map configuration but protects paid search and reverse endpoints', async () => {
    const config = await request(app).get('/api/v1/meta/maps/config');
    expect(config.status).toBe(200);
    expect(config.body.data).toEqual({ provider: 'osm', browserKey: null, searchEnabled: false });
    expect((await request(app).get('/api/v1/meta/maps/search?query=Jakarta')).status).toBe(401);
    expect((await request(app).get('/api/v1/meta/maps/reverse?latitude=-6&longitude=106')).status).toBe(401);
  });
  it('serves region options and rejects malformed parent parameters', async () => {
    const fetchSpy = jest
      .spyOn(global, 'fetch')
      .mockResolvedValue({ ok: true, json: async () => ({ data: [{ code: '31', name: 'DKI Jakarta' }] }) });
    try {
      const response = await request(app).get('/api/v1/meta/regions/provinces');
      expect(response.status).toBe(200);
      expect(response.body.data).toEqual([{ code: '31', name: 'DKI Jakarta' }]);
      const invalid = await request(app).get('/api/v1/meta/regions/regencies?parent[]=31');
      expect(invalid.status).toBe(400);
      expect(fetchSpy).toHaveBeenCalledTimes(1);
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it('mounts region rate limiting middleware on /regions/:level', () => {
    const metaRoutes = require('../meta.routes');
    const regionLayer = metaRoutes.stack.find((layer) => layer.route?.path === '/regions/:level');
    expect(regionLayer.route.stack.length).toBeGreaterThanOrEqual(2);
  });
  it('returns product capabilities and contract links publicly', async () => {
    const response = await request(app).get('/api/v1/meta');

    expect(response.status).toBe(200);
    expect(response.body.data).toEqual(
      expect.objectContaining({
        contractVersion: CONTRACT_VERSION,
        endpointCount: API_ENDPOINTS.length,
        primaryMechanisms: expect.objectContaining({
          directBooking: expect.objectContaining({ status: 'SUPPORTED' }),
          reverseAuction: expect.objectContaining({ status: 'SUPPORTED' })
        }),
        links: {
          contract: '/api/v1/meta/contract',
          openapi: '/api/v1/meta/openapi.json',
          swaggerUi: '/api/v1/meta/docs'
        }
      })
    );
  });

  it('returns the complete endpoint contract', async () => {
    const response = await request(app).get('/api/v1/meta/contract');

    expect(response.status).toBe(200);
    expect(response.body.data.version).toBe(CONTRACT_VERSION);
    expect(response.body.data.endpoints).toHaveLength(API_ENDPOINTS.length);
  });

  it('returns a raw OpenAPI 3.1 document', async () => {
    const response = await request(app).get('/api/v1/meta/openapi.json');

    expect(response.status).toBe(200);
    expect(response.body.openapi).toBe('3.1.0');
    expect(response.body.info.version).toBe(CONTRACT_VERSION);
    expect(response.body.paths['/meta/regions/{level}'].get.parameters).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          name: 'level',
          schema: { type: 'string', enum: ['provinces', 'regencies', 'districts', 'villages'] }
        }),
        expect.objectContaining({ name: 'parent', in: 'query' })
      ])
    );
    expect(response.body.paths['/auctions/{id}/select-winner'].patch).toEqual(
      expect.objectContaining({
        operationId: 'selectReverseAuctionWinner',
        'x-roles': ['BUYER', 'ADMIN']
      })
    );
  });

  it('serves interactive Swagger UI with local assets and scoped security headers', async () => {
    const response = await request(app).get('/api/v1/meta/docs');

    expect(response.status).toBe(200);
    expect(response.headers['content-type']).toMatch(/^text\/html/);
    expect(response.headers['content-security-policy']).toContain("script-src 'self'");
    expect(response.headers['x-robots-tag']).toBe('noindex, nofollow');
    expect(response.text).toContain('<title>Imani Prima Marketplace API</title>');
    expect(response.text).toContain('<base href="/api/v1/meta/docs/">');
    expect(response.text).toContain('./swagger-ui-bundle.js');
  });

  it('serves the local Swagger initialization script without a CDN dependency', async () => {
    const response = await request(app).get('/api/v1/meta/docs/swagger-ui-init.js');

    expect(response.status).toBe(200);
    expect(response.headers['content-type']).toMatch(/^application\/javascript/);
    expect(response.text).toContain('Imani Prima Marketplace API');
    expect(response.text).toContain('persistAuthorization');
  });
});
