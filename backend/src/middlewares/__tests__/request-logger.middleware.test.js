const { EventEmitter } = require('events');

jest.mock('../../utils/logger', () => ({
  error: jest.fn(),
  info: jest.fn(),
  warn: jest.fn()
}));

const logger = require('../../utils/logger');
const requestLoggerMiddleware = require('../request-logger.middleware');

function createRequest() {
  return {
    id: 'request-123',
    method: 'POST',
    originalUrl: '/api/v1/payments?ignored=true',
    ip: '127.0.0.1',
    auth: {
      userId: '11111111-1111-4111-8111-111111111111'
    },
    get: jest.fn((header) => (header === 'user-agent' ? 'jest' : null))
  };
}

function createResponse(statusCode) {
  const res = new EventEmitter();
  res.statusCode = statusCode;
  res.getHeader = jest.fn(() => '128');
  return res;
}

describe('Request logger middleware', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('writes structured completion metadata at the appropriate level', () => {
    const req = createRequest();
    const res = createResponse(429);
    const next = jest.fn();

    requestLoggerMiddleware(req, res, next);
    res.emit('finish');

    expect(next).toHaveBeenCalledWith();
    expect(logger.warn).toHaveBeenCalledWith(
      'http_request_completed',
      expect.objectContaining({
        requestId: 'request-123',
        method: 'POST',
        path: '/api/v1/payments',
        statusCode: 429,
        contentLength: 128,
        actorId: req.auth.userId,
        durationMs: expect.any(Number)
      })
    );
  });
});
