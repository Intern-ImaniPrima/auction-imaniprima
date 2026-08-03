const {
  REQUEST_ID_HEADER,
  requestContextMiddleware,
  resolveRequestId
} = require('../request-context.middleware');

describe('Request context middleware', () => {
  it('preserves a valid incoming request id for distributed tracing', () => {
    const req = {
      get: jest.fn(() => 'client-request-123')
    };
    const res = {
      set: jest.fn()
    };
    const next = jest.fn();

    requestContextMiddleware(req, res, next);

    expect(req.id).toBe('client-request-123');
    expect(res.set).toHaveBeenCalledWith(REQUEST_ID_HEADER, 'client-request-123');
    expect(next).toHaveBeenCalledWith();
  });

  it('replaces malformed request ids with a generated uuid', () => {
    const requestId = resolveRequestId('invalid request id with spaces');

    expect(requestId).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
    );
  });
});
