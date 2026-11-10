const errorMiddleware = require('../error.middleware');

function createResponse() {
  const res = {
    status: jest.fn(),
    json: jest.fn()
  };
  res.status.mockReturnValue(res);
  res.json.mockReturnValue(res);
  return res;
}

describe('Error middleware', () => {
  it('returns a stable message for malformed JSON', () => {
    const error = new SyntaxError('Internal parser details');
    error.status = 400;
    error.type = 'entity.parse.failed';
    const req = {
      id: 'request-123',
      method: 'POST',
      originalUrl: '/api/v1/auth/login'
    };
    const res = createResponse();

    errorMiddleware(error, req, res, jest.fn());

    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json).toHaveBeenCalledWith({
      success: false,
      message: 'Invalid JSON payload',
      requestId: 'request-123'
    });
  });

  it('does not expose internal server error messages', () => {
    const req = {
      id: 'request-456',
      method: 'GET',
      originalUrl: '/api/v1/example'
    };
    const res = createResponse();

    errorMiddleware(new Error('Database credentials leaked here'), req, res, jest.fn());

    expect(res.status).toHaveBeenCalledWith(500);
    expect(res.json).toHaveBeenCalledWith({
      success: false,
      message: 'Internal server error',
      requestId: 'request-456'
    });
  });

  it('answers a database deadlock the service did not translate with a retryable 409', () => {
    const res = createResponse();
    const deadlock = Object.assign(new Error('Raw query failed. Code: `40P01`. deadlock detected'), {
      code: 'P2010',
      meta: { code: '40P01' }
    });

    errorMiddleware(
      deadlock,
      { id: 'request-789', method: 'POST', originalUrl: '/api/v1/rentals' },
      res,
      jest.fn()
    );

    expect(res.status).toHaveBeenCalledWith(409);
    expect(res.json).toHaveBeenCalledWith({
      success: false,
      message: 'Data sedang diproses permintaan lain. Muat ulang lalu coba kembali.',
      requestId: 'request-789'
    });
  });
});
