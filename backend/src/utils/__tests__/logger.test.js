const logger = require('../logger');

describe('Structured logger', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('writes JSON with stable operational fields', () => {
    const consoleSpy = jest.spyOn(console, 'log').mockImplementation(() => {});

    logger.info('test_event', {
      requestId: 'request-123',
      count: 2
    });

    const entry = JSON.parse(consoleSpy.mock.calls[0][0]);
    expect(entry).toMatchObject({
      level: 'info',
      event: 'test_event',
      requestId: 'request-123',
      count: 2
    });
    expect(entry.timestamp).toBeDefined();
  });
});
