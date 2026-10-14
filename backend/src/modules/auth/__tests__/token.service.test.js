process.env.JWT_ACCESS_SECRET = 'test-access-key-'.repeat(4);
process.env.JWT_REFRESH_SECRET = 'test-refresh-key-'.repeat(4);
const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const env = require('../../../config/env');
const {
  signAccessToken,
  signRefreshToken,
  verifyAccessToken,
  verifyRefreshToken
} = require('../token.service');
const user = { id: crypto.randomUUID() };
const sessionId = crypto.randomUUID();

describe('JWT token security', () => {
  it('binds access to a session and keeps audiences/keys separate', () => {
    expect(verifyAccessToken(signAccessToken(user, sessionId))).toMatchObject({
      sub: user.id,
      sid: sessionId
    });
    expect(verifyRefreshToken(signRefreshToken(user, sessionId))).toMatchObject({
      sub: user.id,
      jti: sessionId
    });
    expect(() => verifyAccessToken(signRefreshToken(user, sessionId))).toThrow();
  });
  it.each([
    { audience: 'different-api' },
    { issuer: 'different-issuer' },
    { algorithm: 'HS384' },
    { expiresIn: -1 }
  ])('rejects invalid signed access token options %j', (overrides) => {
    const token = jwt.sign({ sub: user.id, sid: sessionId, type: 'access' }, env.jwtAccessSecret, {
      algorithm: 'HS256',
      issuer: env.jwtIssuer,
      audience: env.jwtAccessAudience,
      expiresIn: '15m',
      ...overrides
    });
    expect(() => verifyAccessToken(token)).toThrow();
  });
  it('requires expiry and session claims even with a valid signature', () => {
    const options = { issuer: env.jwtIssuer, audience: env.jwtAccessAudience };
    const missingSession = jwt.sign({ sub: user.id, type: 'access' }, env.jwtAccessSecret, {
      ...options,
      expiresIn: '15m'
    });
    const missingExpiry = jwt.sign(
      { sub: user.id, sid: sessionId, type: 'access' },
      env.jwtAccessSecret,
      options
    );
    expect(() => verifyAccessToken(missingSession)).toThrow();
    expect(() => verifyAccessToken(missingExpiry)).toThrow();
  });
});
