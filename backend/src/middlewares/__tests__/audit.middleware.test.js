const { EventEmitter } = require('events');

jest.mock('../../modules/audit-logs/audit-log.service', () => ({
  createSafely: jest.fn(),
  sanitizeValue: jest.fn((value) => value)
}));

const auditLogService = require('../../modules/audit-logs/audit-log.service');
const auditMiddleware = require('../audit.middleware');

function createResponse() {
  const response = new EventEmitter();
  response.statusCode = 201;
  response.locals = {};
  response.json = jest.fn((body) => body);
  return response;
}

function createRequest() {
  return {
    method: 'POST',
    originalUrl: '/api/v1/wallet/top-ups',
    body: {
      amount: 100000,
      currency: 'IDR'
    },
    auth: {
      userId: '11111111-1111-4111-8111-111111111111',
      roles: ['BUYER']
    },
    params: {},
    ip: '127.0.0.1',
    get: jest.fn((header) => (header === 'user-agent' ? 'jest' : null))
  };
}

describe('Audit middleware', () => {
  const originalNodeEnv = process.env.NODE_ENV;
  const originalTestAudit = process.env.AUDIT_LOG_IN_TESTS_ENABLED;

  beforeEach(() => {
    jest.clearAllMocks();
    process.env.NODE_ENV = 'development';
    delete process.env.AUDIT_LOG_IN_TESTS_ENABLED;
  });

  afterAll(() => {
    process.env.NODE_ENV = originalNodeEnv;
    if (originalTestAudit === undefined) delete process.env.AUDIT_LOG_IN_TESTS_ENABLED;
    else process.env.AUDIT_LOG_IN_TESTS_ENABLED = originalTestAudit;
  });

  it('keeps audit writes disabled in tests unless explicitly enabled', () => {
    process.env.NODE_ENV = 'test';
    const res = createResponse();
    auditMiddleware(createRequest(), res, jest.fn());
    res.json({ data: { id: '22222222-2222-4222-8222-222222222222' } });
    res.emit('finish');
    expect(auditLogService.createSafely).not.toHaveBeenCalled();
  });

  it('records real listing submission audits when integration tests opt in', () => {
    process.env.NODE_ENV = 'test';
    process.env.AUDIT_LOG_IN_TESTS_ENABLED = 'true';
    const req = createRequest();
    req.method = 'PATCH';
    req.originalUrl = '/api/v1/assets/22222222-2222-4222-8222-222222222222/submit';
    req.auth.roles = ['VENDOR'];
    const res = createResponse();
    res.statusCode = 200;
    auditMiddleware(req, res, jest.fn());
    res.json({ data: { id: '22222222-2222-4222-8222-222222222222', status: 'PENDING_APPROVAL' } });
    res.emit('finish');
    expect(auditLogService.createSafely).toHaveBeenCalledWith(
      expect.objectContaining({
        actorId: req.auth.userId,
        actorRole: 'VENDOR',
        action: 'ASSET_SUBMIT',
        entityType: 'ASSET',
        entityId: '22222222-2222-4222-8222-222222222222'
      })
    );
  });

  it('does not record a rejected request as a successful business action when opted in', () => {
    process.env.NODE_ENV = 'test';
    process.env.AUDIT_LOG_IN_TESTS_ENABLED = 'true';
    const res = createResponse();
    res.statusCode = 403;
    auditMiddleware(createRequest(), res, jest.fn());
    res.json({ success: false, message: 'Forbidden' });
    res.emit('finish');
    expect(auditLogService.createSafely).not.toHaveBeenCalled();
  });

  it('marks a replayed idempotent mutation without recording it as a new business action', () => {
    const req = createRequest();
    const res = createResponse();
    res.locals.idempotencyReplayed = true;

    auditMiddleware(req, res, jest.fn());
    res.json({
      message: 'Wallet topped up successfully',
      data: {
        id: '22222222-2222-4222-8222-222222222222'
      }
    });
    res.emit('finish');

    expect(auditLogService.createSafely).toHaveBeenCalledWith(
      expect.objectContaining({
        actorId: req.auth.userId,
        actorRole: 'BUYER',
        action: 'WALLET_TOP_UP_REPLAYED',
        entityType: 'WALLET',
        entityId: '22222222-2222-4222-8222-222222222222',
        statusCode: 201,
        metadata: expect.objectContaining({
          idempotencyReplayed: true,
          method: 'POST',
          path: '/api/v1/wallet/top-ups'
        })
      })
    );
  });

  it('records an admin order cancellation reason in sanitized request metadata', () => {
    const req = createRequest();
    req.method = 'PATCH';
    req.originalUrl = '/api/v1/orders/22222222-2222-4222-8222-222222222222/cancel';
    req.body = {
      reason: 'Data transaksi perlu dikoreksi oleh admin.'
    };
    req.auth.roles = ['ADMIN'];
    req.params = {
      id: '22222222-2222-4222-8222-222222222222'
    };
    const res = createResponse();
    res.statusCode = 200;

    auditMiddleware(req, res, jest.fn());
    res.json({
      message: 'Order cancelled successfully',
      data: {
        id: req.params.id
      }
    });
    res.emit('finish');

    expect(auditLogService.createSafely).toHaveBeenCalledWith(
      expect.objectContaining({
        actorRole: 'ADMIN',
        action: 'ORDER_CANCEL',
        entityType: 'ORDER',
        entityId: req.params.id,
        metadata: expect.objectContaining({
          requestBody: {
            reason: 'Data transaksi perlu dikoreksi oleh admin.'
          }
        })
      })
    );
  });

  it('records a seller fulfillment note in completion audit metadata', () => {
    const req = createRequest();
    req.method = 'PATCH';
    req.originalUrl = '/api/v1/orders/22222222-2222-4222-8222-222222222222/complete';
    req.body = {
      completionNote: 'Layanan pengiriman selesai sesuai jadwal.'
    };
    req.auth.roles = ['VENDOR'];
    req.params = {
      id: '22222222-2222-4222-8222-222222222222'
    };
    const res = createResponse();
    res.statusCode = 200;

    auditMiddleware(req, res, jest.fn());
    res.json({
      message: 'Order completed successfully',
      data: {
        id: req.params.id
      }
    });
    res.emit('finish');

    expect(auditLogService.createSafely).toHaveBeenCalledWith(
      expect.objectContaining({
        actorRole: 'VENDOR',
        action: 'ORDER_COMPLETE',
        entityType: 'ORDER',
        entityId: req.params.id,
        metadata: expect.objectContaining({
          requestBody: {
            completionNote: 'Layanan pengiriman selesai sesuai jadwal.'
          }
        })
      })
    );
  });
});
