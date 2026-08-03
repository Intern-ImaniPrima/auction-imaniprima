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
});
