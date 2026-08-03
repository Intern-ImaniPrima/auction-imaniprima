const crypto = require('crypto');

const env = require('../../config/env');

const ALGORITHM = 'aes-256-gcm';
const ENVELOPE_VERSION = 'v1';
const IV_BYTES = 12;
const AUTH_TAG_BYTES = 16;

function deriveKey(secret) {
  if (typeof secret !== 'string' || secret.length < 16) {
    const error = new Error('Auth email outbox encryption secret must contain at least 16 characters');
    error.code = 'AUTH_EMAIL_OUTBOX_ENCRYPTION_INVALID';
    throw error;
  }

  return crypto
    .createHash('sha256')
    .update(`imani-marketplace:auth-email-outbox:${ENVELOPE_VERSION}:${secret}`)
    .digest();
}

function encode(value) {
  return value.toString('base64url');
}

function decode(value) {
  return Buffer.from(value, 'base64url');
}

function encryptToken(token, secret = env.authEmailOutboxEncryptionSecret) {
  if (typeof token !== 'string' || token.length < 32) {
    throw new TypeError('Auth email token must contain at least 32 characters');
  }

  const key = deriveKey(secret);
  const iv = crypto.randomBytes(IV_BYTES);
  const cipher = crypto.createCipheriv(ALGORITHM, key, iv, {
    authTagLength: AUTH_TAG_BYTES
  });
  const ciphertext = Buffer.concat([cipher.update(token, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();

  return [ENVELOPE_VERSION, encode(iv), encode(authTag), encode(ciphertext)].join('.');
}

function decryptToken(envelope, secret = env.authEmailOutboxEncryptionSecret) {
  if (typeof envelope !== 'string') {
    throw new TypeError('Encrypted auth email token is required');
  }

  const [version, ivValue, authTagValue, ciphertextValue, ...extra] = envelope.split('.');

  if (
    version !== ENVELOPE_VERSION ||
    !ivValue ||
    !authTagValue ||
    !ciphertextValue ||
    extra.length > 0
  ) {
    const error = new Error('Encrypted auth email token envelope is invalid');
    error.code = 'AUTH_EMAIL_OUTBOX_TOKEN_INVALID';
    throw error;
  }

  try {
    const key = deriveKey(secret);
    const iv = decode(ivValue);
    const authTag = decode(authTagValue);
    const ciphertext = decode(ciphertextValue);

    if (iv.length !== IV_BYTES || authTag.length !== AUTH_TAG_BYTES) {
      throw new Error('Envelope metadata is invalid');
    }

    const decipher = crypto.createDecipheriv(ALGORITHM, key, iv, {
      authTagLength: AUTH_TAG_BYTES
    });
    decipher.setAuthTag(authTag);

    return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
  } catch (cause) {
    const error = new Error('Encrypted auth email token cannot be decrypted');
    error.code = 'AUTH_EMAIL_OUTBOX_TOKEN_INVALID';
    error.cause = cause;
    throw error;
  }
}

function getEncryptionConfigurationStatus(secret = env.authEmailOutboxEncryptionSecret) {
  try {
    deriveKey(secret);

    return {
      status: 'ok',
      algorithm: ALGORITHM,
      keyVersion: 1
    };
  } catch {
    return {
      status: 'error',
      reason: 'invalid_or_missing_secret',
      keyVersion: 1
    };
  }
}

module.exports = {
  decryptToken,
  encryptToken,
  getEncryptionConfigurationStatus
};
