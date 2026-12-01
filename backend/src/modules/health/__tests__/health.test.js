process.env.AUTH_EMAIL_OUTBOX_ENCRYPTION_SECRET = 'health-test-auth-email-outbox-secret';

jest.mock('../../../config/prisma', () => ({
  $queryRaw: jest.fn()
}));

jest.mock('../../../utils/storage/object-storage', () => ({
  providerName: 'local',
  checkHealth: jest.fn().mockResolvedValue({ status: 'ok' })
}));
jest.mock('../../../utils/upload-scanner', () => ({
  checkHealth: jest.fn().mockResolvedValue({ status: 'ok', provider: 'clamav' })
}));

const request = require('supertest');

const app = require('../../../app');
const prisma = require('../../../config/prisma');
const objectStorage = require('../../../utils/storage/object-storage');
const healthService = require('../health.service');
const uploadScanner = require('../../../utils/upload-scanner');

describe('Health endpoint', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    healthService.resetHealthCache();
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
    expect(response.body.data.checks.storage).toMatchObject({
      status: 'ok',
      provider: 'local'
    });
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

  it('returns 503 readiness when storage is unavailable', async () => {
    prisma.$queryRaw.mockResolvedValue([{ '?column?': 1 }]);
    objectStorage.checkHealth.mockRejectedValueOnce(new Error('Volume is read-only'));

    const response = await request(app).get('/api/v1/health/ready');

    expect(response.status).toBe(503);
    expect(response.body.data.checks.database.status).toBe('ok');
    expect(response.body.data.checks.storage).toMatchObject({
      status: 'error',
      provider: 'local',
      reason: 'unavailable'
    });
  });

  it('returns 503 readiness when upload scanning is unavailable', async () => {
    prisma.$queryRaw.mockResolvedValue([{ '?column?': 1 }]);
    uploadScanner.checkHealth.mockResolvedValueOnce({ status: 'error', provider: 'clamav' });
    const response = await request(app).get('/api/v1/health/ready');
    expect(response.status).toBe(503);
    expect(response.body.data.checks.fileScanner).toEqual({ status: 'error', provider: 'clamav' });
  });

  it('reports a storage timeout without exposing its internal error', async () => {
    const result = await healthService.checkStorage({
      timeoutMs: 5,
      storage: {
        providerName: 'local',
        checkHealth: jest.fn().mockReturnValue(new Promise(() => {}))
      }
    });

    expect(result).toMatchObject({
      status: 'error',
      provider: 'local',
      reason: 'timeout'
    });
  });

  it('keeps the database-specific health endpoint independent from storage readiness', async () => {
    prisma.$queryRaw.mockResolvedValue([{ '?column?': 1 }]);
    objectStorage.checkHealth.mockRejectedValueOnce(new Error('Volume is unavailable'));

    const response = await request(app).get('/api/v1/health/db');

    expect(response.status).toBe(200);
    expect(response.body.data).toMatchObject({
      database: 'postgresql',
      status: 'ok'
    });
    expect(objectStorage.checkHealth).not.toHaveBeenCalled();
  });
});
