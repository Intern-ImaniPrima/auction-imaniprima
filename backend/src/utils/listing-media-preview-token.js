const crypto = require('node:crypto');
const env = require('../config/env');

const DEFAULT_TTL_MS = 15 * 60 * 1000;
const TOKEN_PATTERN = /^(\d{13})\.([a-f0-9]{64})$/;

function signPayload(secret, assetId, storageUrl, expiresAt) {
  return crypto
    .createHmac('sha256', secret)
    .update(`listing-media-preview:v1\n${assetId}\n${storageUrl}\n${expiresAt}`)
    .digest('hex');
}

function createListingMediaPreviewToken({
  assetId,
  storageUrl,
  ttlMs = DEFAULT_TTL_MS,
  now = Date.now(),
  secret = env.jwtAccessSecret
} = {}) {
  if (!secret || !assetId || !storageUrl) {
    return null;
  }

  const expiresAt = String(Math.floor(now + ttlMs));
  const signature = signPayload(secret, assetId, storageUrl, expiresAt);
  return `${expiresAt}.${signature}`;
}

function verifyListingMediaPreviewToken(
  token,
  { assetId, storageUrl, now = Date.now(), secret = env.jwtAccessSecret } = {}
) {
  if (typeof token !== 'string' || !secret || !assetId || !storageUrl) {
    return false;
  }

  const match = TOKEN_PATTERN.exec(token);
  if (!match) {
    return false;
  }

  const [, expiresAt, signatureHex] = match;
  if (Number(expiresAt) <= now) {
    return false;
  }

  const expectedHex = signPayload(secret, assetId, storageUrl, expiresAt);
  const actual = Buffer.from(signatureHex, 'hex');
  const expected = Buffer.from(expectedHex, 'hex');
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

module.exports = {
  createListingMediaPreviewToken,
  verifyListingMediaPreviewToken
};
