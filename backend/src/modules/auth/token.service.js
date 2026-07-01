const crypto = require('crypto');
const jwt = require('jsonwebtoken');

const env = require('../../config/env');
const HttpError = require('../../utils/http-error');
const { getUserRoleNames } = require('./auth.serializer');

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

function signAccessToken(user) {
  return jwt.sign(
    {
      sub: user.id,
      type: 'access',
      email: user.email,
      roles: getUserRoleNames(user),
      jti: crypto.randomUUID()
    },
    getRequiredSecret(env.jwtAccessSecret, 'JWT_ACCESS_SECRET'),
    { expiresIn: env.accessTokenExpiresIn }
  );
}

function signRefreshToken(user) {
  return jwt.sign(
    {
      sub: user.id,
      type: 'refresh',
      jti: crypto.randomUUID()
    },
    getRequiredSecret(env.jwtRefreshSecret, 'JWT_REFRESH_SECRET'),
    { expiresIn: env.refreshTokenExpiresIn }
  );
}

function verifyAccessToken(token) {
  const payload = jwt.verify(token, getRequiredSecret(env.jwtAccessSecret, 'JWT_ACCESS_SECRET'));

  if (payload.type !== 'access') {
    throw new HttpError(401, 'Invalid access token');
  }

  return payload;
}

function verifyRefreshToken(token) {
  const payload = jwt.verify(token, getRequiredSecret(env.jwtRefreshSecret, 'JWT_REFRESH_SECRET'));

  if (payload.type !== 'refresh') {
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
