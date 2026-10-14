const crypto = require('crypto');
const jwt = require('jsonwebtoken');

const env = require('../../config/env');
const HttpError = require('../../utils/http-error');

function getRequiredSecret(secret, name) {
  if (!secret) {
    throw new HttpError(500, `${name} is not configured`);
  }

  return secret;
}

function hashToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function parseExpiresIn(expiresIn) {
  if (typeof expiresIn === 'number') {
    return expiresIn * 1000;
  }

  const match = String(expiresIn).match(/^(\d+)([smhd])$/);

  if (!match) {
    throw new HttpError(500, 'Refresh token expiration format is invalid');
  }

  const value = Number(match[1]);
  const unit = match[2];
  const multipliers = {
    s: 1000,
    m: 60 * 1000,
    h: 60 * 60 * 1000,
    d: 24 * 60 * 60 * 1000
  };

  return value * multipliers[unit];
}

function getRefreshTokenExpiresAt() {
  return new Date(Date.now() + parseExpiresIn(env.refreshTokenExpiresIn));
}

function signAccessToken(user, sessionId) {
  return jwt.sign(
    {
      sub: user.id,
      type: 'access',
      sid: sessionId,
      jti: crypto.randomUUID()
    },
    getRequiredSecret(env.jwtAccessSecret, 'JWT_ACCESS_SECRET'),
    {
      algorithm: 'HS256',
      issuer: env.jwtIssuer,
      audience: env.jwtAccessAudience,
      expiresIn: env.accessTokenExpiresIn
    }
  );
}

function signRefreshToken(user, sessionId) {
  return jwt.sign(
    {
      sub: user.id,
      type: 'refresh',
      jti: sessionId
    },
    getRequiredSecret(env.jwtRefreshSecret, 'JWT_REFRESH_SECRET'),
    {
      algorithm: 'HS256',
      issuer: env.jwtIssuer,
      audience: env.jwtRefreshAudience,
      expiresIn: env.refreshTokenExpiresIn
    }
  );
}

function verifyAccessToken(token) {
  const payload = jwt.verify(token, getRequiredSecret(env.jwtAccessSecret, 'JWT_ACCESS_SECRET'), {
    algorithms: ['HS256'],
    issuer: env.jwtIssuer,
    audience: env.jwtAccessAudience
  });

  if (
    !payload ||
    typeof payload !== 'object' ||
    payload.type !== 'access' ||
    typeof payload.sub !== 'string' ||
    !payload.sub ||
    typeof payload.sid !== 'string' ||
    !payload.sid ||
    !Number.isFinite(payload.exp)
  ) {
    throw new HttpError(401, 'Invalid access token');
  }

  return payload;
}

function verifyRefreshToken(token) {
  const payload = jwt.verify(token, getRequiredSecret(env.jwtRefreshSecret, 'JWT_REFRESH_SECRET'), {
    algorithms: ['HS256'],
    issuer: env.jwtIssuer,
    audience: env.jwtRefreshAudience
  });

  if (
    !payload ||
    typeof payload !== 'object' ||
    payload.type !== 'refresh' ||
    typeof payload.sub !== 'string' ||
    !payload.sub ||
    typeof payload.jti !== 'string' ||
    !payload.jti ||
    !Number.isFinite(payload.exp)
  ) {
    throw new HttpError(401, 'Invalid refresh token');
  }

  return payload;
}

module.exports = {
  getRefreshTokenExpiresAt,
  hashToken,
  signAccessToken,
  signRefreshToken,
  verifyAccessToken,
  verifyRefreshToken
};
