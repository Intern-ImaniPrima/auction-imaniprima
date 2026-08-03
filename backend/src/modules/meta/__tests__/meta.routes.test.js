const request = require('supertest');

const app = require('../../../app');
const { API_ENDPOINTS, CONTRACT_VERSION } = require('../../../contracts/api-contract');

describe('API metadata routes', () => {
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
        })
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
    expect(response.body.paths['/auctions/{id}/select-winner'].patch).toEqual(
      expect.objectContaining({
        operationId: 'selectReverseAuctionWinner',
        'x-roles': ['BUYER', 'ADMIN']
      })
    );
  });
});
