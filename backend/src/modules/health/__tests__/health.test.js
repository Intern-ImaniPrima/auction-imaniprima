process.env.AUTH_EMAIL_OUTBOX_ENCRYPTION_SECRET =
  'health-test-auth-email-outbox-secret';

jest.mock('../../../config/prisma', () => ({
  $queryRaw: jest.fn()
}));

const request = require('supertest');

const app = require('../../../app');
const prisma = require('../../../config/prisma');
const healthService = require('../health.service');

describe('Health endpoint', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('preserves the legacy service health response without querying the database', async () => {
    const response = await request(app).get('/api/v1/health');

    expect(response.status).toBe(200);
    expect(response.body.success).toBe(true);
    expect(response.body.message).toBe('Service is healthy');
    expect(response.body.data.status).toBe('ok');
    expect(response.headers['x-request-id']).toBeDefined();
    expect(prisma.$queryRaw).not.toHaveBeenCalled();
  });

  it('returns explicit service liveness without querying the database', async () => {
    const response = await request(app).get('/api/v1/health/live');

    expect(response.status).toBe(200);
    expect(response.body.message).toBe('Service is alive');
    expect(response.body.data.status).toBe('alive');
    expect(prisma.$queryRaw).not.toHaveBeenCalled();
  });

  it('returns readiness when PostgreSQL responds', async () => {
    prisma.$queryRaw.mockResolvedValue([{ '?column?': 1 }]);

    const response = await request(app).get('/api/v1/health/ready');

    expect(response.status).toBe(200);
    expect(response.body.message).toBe('Service is ready');
    expect(response.body.data.status).toBe('ready');
    expect(response.body.data.checks.database.status).toBe('ok');
    expect(response.body.data.checks.authEmail).toMatchObject({
      status: 'ok',
      provider: 'preview'
    });
    expect(response.body.data.checks.authEmailOutbox).toEqual({
      status: 'ok',
      algorithm: 'aes-256-gcm',
      keyVersion: 1
    });
  });

  it('returns 503 readiness when PostgreSQL is unavailable', async () => {
    prisma.$queryRaw.mockRejectedValue(new Error('Connection unavailable'));

    const response = await request(app).get('/api/v1/health/ready');

    expect(response.status).toBe(503);
    expect(response.body.success).toBe(false);
    expect(response.body.message).toBe('Service is not ready');
    expect(response.body.data.status).toBe('not_ready');
    expect(response.body.data.checks.database).toMatchObject({
      status: 'error',
      reason: 'unavailable'
    });
    expect(response.body.requestId).toBe(response.headers['x-request-id']);
  });

  it('reports a database health timeout without exposing an internal error', async () => {
    prisma.$queryRaw.mockReturnValue(new Promise(() => {}));

    const result = await healthService.checkDatabase({ timeoutMs: 5 });

    expect(result).toMatchObject({
      status: 'error',
      reason: 'timeout'
    });
  });
});
