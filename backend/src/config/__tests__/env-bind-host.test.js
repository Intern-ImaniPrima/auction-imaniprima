jest.mock('dotenv', () => ({ config: jest.fn() }));

describe('HTTP bind address', () => {
  const originalMode = process.env.NODE_ENV;
  const originalHost = process.env.BIND_HOST;

  afterEach(() => {
    if (originalMode === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = originalMode;
    if (originalHost === undefined) delete process.env.BIND_HOST;
    else process.env.BIND_HOST = originalHost;
  });

  test.each([
    [undefined, undefined, '127.0.0.1'],
    ['development', undefined, '127.0.0.1'],
    ['production', undefined, '0.0.0.0'],
    ['test', undefined, '0.0.0.0'],
    ['development', '::1', '::1']
  ])('mode %s and override %s bind to %s', (mode, override, expected) => {
    if (mode === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = mode;
    if (override === undefined) delete process.env.BIND_HOST;
    else process.env.BIND_HOST = override;
    jest.isolateModules(() => {
      expect(require('../env').bindHost).toBe(expected);
    });
  });
});
