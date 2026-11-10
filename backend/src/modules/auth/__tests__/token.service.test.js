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
  it('rejects unsigned and payload-tampered tokens before accepting identity', () => {
    const unsigned =
      Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url') +
      '.' +
      Buffer.from(
        JSON.stringify({
          sub: user.id,
          sid: sessionId,
          type: 'access',
          exp: Math.floor(Date.now() / 1000) + 300
        })
      ).toString('base64url') +
      '.';
    expect(() => verifyAccessToken(unsigned)).toThrow();
    const parts = signAccessToken(user, sessionId).split('.');
    parts[1] = Buffer.from(
      JSON.stringify({
        ...JSON.parse(Buffer.from(parts[1], 'base64url').toString()),
        sub: crypto.randomUUID()
      })
    ).toString('base64url');
    expect(() => verifyAccessToken(parts.join('.'))).toThrow();
  });
  it('rejects future validity and wrong token purpose even with the correct signing key and audience', () => {
    const options = {
      algorithm: 'HS256',
      issuer: env.jwtIssuer,
      audience: env.jwtAccessAudience,
      expiresIn: '2h'
    };
    const future = jwt.sign({ sub: user.id, sid: sessionId, type: 'access' }, env.jwtAccessSecret, {
      ...options,
      notBefore: '1h'
    });
    const wrongPurpose = jwt.sign(
      { sub: user.id, sid: sessionId, type: 'refresh' },
      env.jwtAccessSecret,
      options
    );
    expect(() => verifyAccessToken(future)).toThrow();
    expect(() => verifyAccessToken(wrongPurpose)).toThrow();
    const wrongRefreshPurpose = jwt.sign(
      { sub: user.id, jti: sessionId, type: 'access' },
      env.jwtRefreshSecret,
      { ...options, audience: env.jwtRefreshAudience }
    );
    expect(() => verifyRefreshToken(wrongRefreshPurpose)).toThrow();
  });
  it('does not trust attacker-supplied JWK/JWK-set locations or fetch verification keys', () => {
    const fetch = jest.spyOn(global, 'fetch');
    try {
      for (const header of [
        { jku: 'https://attacker.invalid/jwks' },
        { x5u: 'https://attacker.invalid/cert' },
        { jwk: { kty: 'oct', k: Buffer.from('attacker-key').toString('base64url') } }
      ]) {
        const token = jwt.sign(
          { sub: user.id, sid: sessionId, type: 'access' },
          'attacker-only-signing-key',
          {
            algorithm: 'HS256',
            issuer: env.jwtIssuer,
            audience: env.jwtAccessAudience,
            expiresIn: '15m',
            header
          }
        );
        expect(() => verifyAccessToken(token)).toThrow();
      }
      expect(fetch).not.toHaveBeenCalled();
    } finally {
      fetch.mockRestore();
    }
  });
});
