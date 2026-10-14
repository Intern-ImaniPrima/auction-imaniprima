const crypto = require('node:crypto');
const env = require('../../config/env');

function key() {
  if (typeof env.mfaEncryptionSecret !== 'string' || env.mfaEncryptionSecret.length < 16) {
    throw new Error('MFA encryption is not configured');
  }
  return crypto.createHash('sha256').update(`imani-marketplace:mfa:v1:${env.mfaEncryptionSecret}`).digest();
}

function encryptSecret(secret, userId) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key(), iv);
  cipher.setAAD(Buffer.from(`mfa:v1:${userId}`));
  const bytes = Buffer.concat([cipher.update(secret, 'utf8'), cipher.final()]);
  return [
    'v1',
    iv.toString('base64url'),
    cipher.getAuthTag().toString('base64url'),
    bytes.toString('base64url')
  ].join('.');
}

function decryptSecret(envelope, userId) {
  const [version, iv, tag, bytes, ...extra] = String(envelope).split('.');
  if (version !== 'v1' || !iv || !tag || !bytes || extra.length) throw new Error('Invalid MFA envelope');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key(), Buffer.from(iv, 'base64url'));
  decipher.setAAD(Buffer.from(`mfa:v1:${userId}`));
  decipher.setAuthTag(Buffer.from(tag, 'base64url'));
  return Buffer.concat([decipher.update(Buffer.from(bytes, 'base64url')), decipher.final()]).toString('utf8');
}

function hashRecoveryCode(code, userId) {
  return crypto.createHash('sha256').update(`mfa-recovery:v1:${userId}:${code.toLowerCase()}`).digest('hex');
}

function generateRecoveryCodes(userId) {
  const recoveryCodes = Array.from({ length: 10 }, () =>
    crypto.randomBytes(16).toString('hex').match(/.{8}/g).join('-')
  );
  return { recoveryCodes, recoveryCodeHashes: recoveryCodes.map((code) => hashRecoveryCode(code, userId)) };
}

module.exports = { encryptSecret, decryptSecret, hashRecoveryCode, generateRecoveryCodes };
