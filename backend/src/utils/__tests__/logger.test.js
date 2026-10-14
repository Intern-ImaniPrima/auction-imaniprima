const logger = require('../logger');
const env = require('../../config/env');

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

  it('redacts nested secrets, connection passwords, and bearer values', () => {
    const spy = jest.spyOn(console, 'error').mockImplementation(() => {});
    logger.error('security_event', {
      password: 'private-password',
      nested: { refreshToken: 'private-refresh-token' },
      message: 'Bearer private-bearer-value postgresql://user:private-db-password@localhost/db',
      data: Buffer.from('private-file')
    });
    const output = spy.mock.calls[0][0];
    for (const value of [
      'private-password',
      'private-refresh-token',
      'private-bearer-value',
      'private-db-password',
      'private-file'
    ]) {
      expect(output).not.toContain(value);
    }
    expect(output).toContain('[REDACTED]');
  });

  it('handles circular metadata and suppresses production error messages/stacks', () => {
    const previous = env.nodeEnv;
    const spy = jest.spyOn(console, 'log').mockImplementation(() => {});
    const metadata = {};
    metadata.self = metadata;
    expect(() => logger.info('circular_event', metadata)).not.toThrow();
    expect(spy.mock.calls[0][0]).toContain('[CIRCULAR]');
    env.nodeEnv = 'production';
    try {
      const result = logger.serializeError(new Error('private SQL values'));
      expect(result.message).toBe('[REDACTED]');
      expect(result.stack).toBeNull();
    } finally {
      env.nodeEnv = previous;
    }
  });

  it('redacts authenticator enrollment data and recovery codes', () => {
    const spy = jest.spyOn(console, 'log').mockImplementation(() => {});
    logger.info('mfa_event', {
      mfaCode: '123456',
      recoveryCodes: ['one-time-recovery-code'],
      enrollment: {
        secret: 'private-authenticator-secret',
        otpauthUri: 'otpauth://totp/private-account',
        qrCodeDataUrl: 'data:image/png;base64,private-qr-data'
      },
      recoveryCodesRemaining: 9,
      userId: 'user-123'
    });
    const entry = JSON.parse(spy.mock.calls[0][0]);
    expect(entry.mfaCode).toBe('[REDACTED]');
    expect(entry.recoveryCodes).toBe('[REDACTED]');
    expect(Object.values(entry.enrollment)).toEqual(Array(3).fill('[REDACTED]'));
    expect(entry.userId).toBe('user-123');
  });
});
